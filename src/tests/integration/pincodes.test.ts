import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { ServiceablePincode, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { PincodeService } from '../../services/pincodeService';
import { PincodeController } from '../../controllers/PincodeController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type { PincodeStore } from '../../repositories/PincodeRepository';

function makePincodesApp() {
  const secret = 'a'.repeat(40);
  const users: Record<'customer' | 'staff' | 'admin', User> = {
    customer: {
      id: randomUUID(), name: 'Cust', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543210', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    staff: {
      id: randomUUID(), name: 'Staff', username: 'staff1', googleSub: null, emailVerifiedAt: null, phone: null, email: 'staff@v.test',
      role: 'staff', passwordHash: 'h', active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    admin: {
      id: randomUUID(), name: 'Admin', username: 'admin1', googleSub: null, emailVerifiedAt: null, phone: null, email: 'admin@v.test',
      role: 'admin', passwordHash: 'h', active: true, createdAt: new Date(), updatedAt: new Date(),
    },
  };

  const rows: ServiceablePincode[] = [
    { pincode: '151001', area: 'Bathinda HO', city: 'Bathinda', active: true, createdAt: new Date(), updatedAt: new Date() },
    { pincode: '151302', area: 'Talwandi Sabo', city: 'Bathinda', active: true, createdAt: new Date(), updatedAt: new Date() },
    { pincode: '151005', area: 'Thermal Colony', city: 'Bathinda', active: false, createdAt: new Date(), updatedAt: new Date() },
  ];

  const store: PincodeStore = {
    listActive: async () => rows.filter((r) => r.active),
    isActive: async (p) => rows.some((r) => r.pincode === p && r.active),
    findByPincode: async (p) => rows.find((r) => r.pincode === p) ?? null,
    listAdmin: async ({ active, skip, take }) => {
      const filtered = active === undefined ? rows : rows.filter((r) => r.active === active);
      return { items: filtered.slice(skip, skip + take), total: filtered.length };
    },
    create: async (input) => {
      const row: ServiceablePincode = {
        pincode: input.pincode,
        area: input.area,
        city: input.city,
        active: input.active,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      rows.push(row);
      return row;
    },
    update: async (pincode, input) => {
      const row = rows.find((r) => r.pincode === pincode)!;
      Object.assign(row, input);
      return row;
    },
  };

  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/vardhman',
    CORS_ORIGINS: 'https://shop.vardhman.test',
    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    OTP_HASH_SECRET: 'c'.repeat(40),
  });

  const authMiddleware = createAuthMiddleware(secret, {
    findActiveById: async (id) => Object.values(users).find((u) => u.id === id) ?? null,
  });

  const app = createApp(config, {
    healthController: new HealthController(new HealthService({ ping: vi.fn().mockResolvedValue(true) })),
    authMiddleware,
    pincodeController: new PincodeController(new PincodeService(store)),
  });

  return {
    app,
    tokCust: signAccessToken(users.customer.id, 'customer', secret, 900),
    tokStaff: signAccessToken(users.staff.id, 'staff', secret, 900),
    tokAdmin: signAccessToken(users.admin.id, 'admin', secret, 900),
  };
}

describe('Phase 1 Pincodes HTTP integration', () => {
  it('serves active pincodes publicly and enforces admin-only RBAC for mutations', async () => {
    const { app, tokCust, tokStaff, tokAdmin } = makePincodesApp();

    // Public GET -> only active
    const pubRes = await request(app).get('/api/v1/serviceable-pincodes');
    expect(pubRes.status).toBe(200);
    expect(pubRes.body).toEqual([
      { pincode: '151001', area: 'Bathinda HO', city: 'Bathinda' },
      { pincode: '151302', area: 'Talwandi Sabo', city: 'Bathinda' },
    ]);

    // Admin list -> unauth 401, customer 403, staff 200 (read allowed)
    expect((await request(app).get('/api/v1/admin/serviceable-pincodes')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/serviceable-pincodes').set('Authorization', `Bearer ${tokCust}`)).status).toBe(403);
    const staffList = await request(app)
      .get('/api/v1/admin/serviceable-pincodes')
      .set('Authorization', `Bearer ${tokStaff}`);
    expect(staffList.status).toBe(200);
    expect(staffList.headers['x-total-count']).toBe('3');

    // Staff cannot mutate (403)
    expect(
      (
        await request(app)
          .post('/api/v1/admin/serviceable-pincodes')
          .set('Authorization', `Bearer ${tokStaff}`)
          .send({ pincode: '151101', area: 'Bhucho Mandi' })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch('/api/v1/admin/serviceable-pincodes/151001')
          .set('Authorization', `Bearer ${tokStaff}`)
          .send({ active: false })
      ).status
    ).toBe(403);

    // Admin creates & validates bad pincode format
    const bad = await request(app)
      .post('/api/v1/admin/serviceable-pincodes')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ pincode: '05100', area: 'Bad' });
    expect(bad.status).toBe(400);

    const created = await request(app)
      .post('/api/v1/admin/serviceable-pincodes')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ pincode: '151101', area: 'Bhucho Mandi', city: 'Bathinda' });
    expect(created.status).toBe(201);
    expect(created.body.pincode).toBe('151101');

    // Admin toggles active=false -> removed from public list
    const toggled = await request(app)
      .patch('/api/v1/admin/serviceable-pincodes/151101')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ active: false });
    expect(toggled.status).toBe(200);
    expect(toggled.body.active).toBe(false);

    const afterPub = await request(app).get('/api/v1/serviceable-pincodes');
    expect(afterPub.body.some((r: { pincode: string }) => r.pincode === '151101')).toBe(false);
  });
});
