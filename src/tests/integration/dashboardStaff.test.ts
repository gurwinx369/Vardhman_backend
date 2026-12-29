import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { DashboardService } from '../../services/dashboardService';
import { DashboardController } from '../../controllers/DashboardController';
import { StaffService } from '../../services/staffService';
import { StaffController } from '../../controllers/StaffController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type { StaffRecord, StaffStore } from '../../repositories/StaffRepository';

function makeApp() {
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

  const staffRows: StaffRecord[] = [
    {
      id: users.admin.id, name: 'Admin', username: 'admin1', email: 'admin@v.test', role: 'admin',
      active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    {
      id: users.staff.id, name: 'Staff', username: 'staff1', email: 'staff@v.test', role: 'staff',
      active: true, createdAt: new Date(), updatedAt: new Date(),
    },
  ];

  const staffStore: StaffStore = {
    listStaff: async (skip, take) => ({ items: staffRows.slice(skip, skip + take), total: staffRows.length }),
    findByEmail: async (email) => staffRows.find((r) => r.email === email) ?? null,
    findByUsername: async (username) => staffRows.find((r) => r.username === username) ?? null,
    findStaffById: async (id) => staffRows.find((r) => r.id === id) ?? null,
    createStaff: async (input) => {
      const r: StaffRecord = {
        id: randomUUID(), name: input.name, username: input.username, email: input.email ?? null, role: input.role,
        active: true, createdAt: new Date(), updatedAt: new Date(),
      };
      staffRows.push(r);
      return r;
    },
    updateStaffAndRevokeSessions: async (input) => {
      const r = staffRows.find((x) => x.id === input.id)!;
      if (input.active !== undefined) r.active = input.active;
      if (input.role !== undefined) r.role = input.role;
      return r;
    },
    resetPasswordAndRevokeSessions: async (id) => staffRows.find((x) => x.id === id)!,
  };

  const dashboardController = new DashboardController(
    new DashboardService({
      getEligibleOrderStats: async () => ({ ordersCount: 3, revenuePaise: 150_000 }),
      getDashboardCounts: async () => ({
        activeSkus: 20, schoolsCount: 4, lowStockCount: 2, dailyRevenueTargetPaise: 300_000, actionItemsCount: 1,
      }),
    })
  );
  const staffController = new StaffController(
    new StaffService(staffStore, { sendPasswordReset: vi.fn(async () => undefined) }, { webAppUrl: 'https://admin.v.test', passwordResetTtlMs: 1800000 })
  );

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
    dashboardController,
    staffController,
  });

  return {
    app,
    staffId: users.staff.id,
    tokCust: signAccessToken(users.customer.id, 'customer', secret, 900),
    tokStaff: signAccessToken(users.staff.id, 'staff', secret, 900),
    tokAdmin: signAccessToken(users.admin.id, 'admin', secret, 900),
  };
}

describe('Modules 13 & 14 Dashboard + Staff HTTP integration', () => {
  it('enforces RBAC on dashboard and strictly admin-only RBAC on /admin/staff', async () => {
    const { app, staffId, tokCust, tokStaff, tokAdmin } = makeApp();

    // Unauth -> 401
    expect((await request(app).get('/api/v1/admin/dashboard/summary')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/staff')).status).toBe(401);

    // Customer -> 403
    expect((await request(app).get('/api/v1/admin/dashboard/summary').set('Authorization', `Bearer ${tokCust}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/staff').set('Authorization', `Bearer ${tokCust}`)).status).toBe(403);

    // Staff allowed on dashboard, FORBIDDEN on ALL /admin/staff routes
    const dashRes = await request(app).get('/api/v1/admin/dashboard/summary').set('Authorization', `Bearer ${tokStaff}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body).toEqual({
      ordersToday: 3,
      ordersDiff: '0%',
      revenue: 1500,
      revenueDiff: '0%',
      activeSkus: 20,
      schoolsCount: 4,
      lowStockCount: 2,
      targetPercent: 50,
      actionItemsCount: 1,
    });
    expect((await request(app).get('/api/v1/admin/staff').set('Authorization', `Bearer ${tokStaff}`)).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/staff').set('Authorization', `Bearer ${tokStaff}`).send({ name: 'X', username: 'xuser', password: 'TempPassword!123' })).status).toBe(403);
    expect((await request(app).patch(`/api/v1/admin/staff/${staffId}`).set('Authorization', `Bearer ${tokStaff}`).send({ active: false })).status).toBe(403);
    expect((await request(app).post(`/api/v1/admin/staff/${staffId}/reset-password`).set('Authorization', `Bearer ${tokStaff}`).send({ newPassword: 'NewStrongPassword!123' })).status).toBe(403);

    // Admin list -> bare array + X-Total-Count, no passwordHash
    const listRes = await request(app).get('/api/v1/admin/staff').set('Authorization', `Bearer ${tokAdmin}`);
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body)).toBe(true);
    expect(listRes.headers['x-total-count']).toBe('2');
    expect(listRes.body[0].passwordHash).toBeUndefined();

    // Admin create username-only staff + reset password + disable
    const inv = await request(app)
      .post('/api/v1/admin/staff')
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ name: 'Invited Ops', username: 'ops2_user', password: 'InitPassword!123', role: 'staff' });
    expect(inv.status).toBe(201);
    expect(inv.body.username).toBe('ops2_user');
    expect(inv.body.email).toBeNull();

    const rst = await request(app)
      .post(`/api/v1/admin/staff/${inv.body.id}/reset-password`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ newPassword: 'NewStrongPassword!456' });
    expect(rst.status).toBe(200);
    expect(rst.body).toEqual({ reset: true });

    const dis = await request(app)
      .patch(`/api/v1/admin/staff/${inv.body.id}`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ active: false });
    expect(dis.status).toBe(200);
    expect(dis.body.active).toBe(false);
  });
});
