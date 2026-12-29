import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { School, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { SchoolService } from '../../services/schoolService';
import { SchoolController } from '../../controllers/SchoolController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type { SchoolStore } from '../../repositories/SchoolRepository';

function makeSchoolsApp() {
  const secret = 'a'.repeat(40);
  const users: Record<'customer' | 'staff' | 'admin', User> = {
    customer: {
      id: randomUUID(), name: 'Cust', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543210', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    staff: {
      id: randomUUID(), name: 'Staff', username: null, googleSub: null, emailVerifiedAt: null, phone: null, email: 'staff@v.test',
      role: 'staff', passwordHash: 'h', active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    admin: {
      id: randomUUID(), name: 'Admin', username: null, googleSub: null, emailVerifiedAt: null, phone: null, email: 'admin@v.test',
      role: 'admin', passwordHash: 'h', active: true, createdAt: new Date(), updatedAt: new Date(),
    },
  };

  const rows: School[] = [];
  const store: SchoolStore = {
    async list(filter) {
      let out = rows.filter((s) => !s.deletedAt);
      if (filter.publicOnly) out = out.filter((s) => s.showInCustomerApp);
      else if (filter.visible !== undefined) out = out.filter((s) => s.showInCustomerApp === filter.visible);
      if (filter.board) out = out.filter((s) => s.board === filter.board);
      if (filter.type) out = out.filter((s) => s.type?.toLowerCase() === filter.type!.toLowerCase());
      if (filter.query) {
        const q = filter.query.toLowerCase();
        out = out.filter((s) => s.name.toLowerCase().includes(q));
      }
      return { items: out.slice(filter.skip, filter.skip + filter.take), total: out.length };
    },
    findVisibleBySlug: async (slug) => rows.find((s) => s.slug === slug && s.showInCustomerApp && !s.deletedAt) ?? null,
    findActiveById: async (id) => rows.find((s) => s.id === id && !s.deletedAt) ?? null,
    findBySlugIncludingDeleted: async (slug) => rows.find((s) => s.slug === slug) ?? null,
    create: async (data) => {
      const now = new Date();
      const row: School = {
        id: randomUUID(), slug: data.slug, name: data.name, shortName: data.shortName, board: data.board,
        affiliationCode: data.affiliationCode ?? null, type: data.type ?? null, address: data.address ?? null,
        location: data.location ?? null, logoUrl: data.logoUrl ?? null, uniformColors: data.uniformColors ?? [],
        classLevels: data.classLevels ?? [], showInCustomerApp: data.showInCustomerApp ?? true,
        deliveryDays: data.deliveryDays ?? null, deletedAt: null, createdAt: now, updatedAt: now,
      };
      rows.push(row);
      return row;
    },
    update: async (id, data) => {
      const row = rows.find((r) => r.id === id)!;
      Object.assign(row, data, { updatedAt: new Date() });
      return row;
    },
    softDelete: async (id) => {
      rows.find((r) => r.id === id)!.deletedAt = new Date();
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
  const schoolController = new SchoolController(new SchoolService(store));
  const healthController = new HealthController(
    new HealthService({ ping: vi.fn().mockResolvedValue(true) })
  );

  const app = createApp(config, { healthController, authMiddleware, schoolController });
  const tokenFor = (role: 'customer' | 'staff' | 'admin') =>
    signAccessToken(users[role].id, role, secret, 900);

  return { app, tokenFor };
}

describe('Module 4 Schools HTTP integration', () => {
  it('enforces RBAC on /api/v1/admin/schools', async () => {
    const { app, tokenFor } = makeSchoolsApp();
    expect((await request(app).get('/api/v1/admin/schools')).status).toBe(401);
    expect(
      (await request(app).get('/api/v1/admin/schools').set('Authorization', `Bearer ${tokenFor('customer')}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/admin/schools').set('Authorization', `Bearer ${tokenFor('staff')}`)).status
    ).toBe(200);
  });

  it('supports create -> public list/slug (bare array + X-Total-Count) -> hide -> soft delete', async () => {
    const { app, tokenFor } = makeSchoolsApp();
    const auth = `Bearer ${tokenFor('admin')}`;

    const createRes = await request(app)
      .post('/api/v1/admin/schools')
      .set('Authorization', auth)
      .send({
        name: 'Cambridge Heights School',
        board: 'CAMBRIDGE',
        classLevels: ['N', '1', '2'],
        logoUrl: 'https://cdn.test/schools/ch.png',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.slug).toBe('cambridge-heights-school');
    expect(createRes.body.productCount).toBe(0);

    const pubList = await request(app).get('/api/v1/schools?board=CAMBRIDGE&page=1&limit=10');
    expect(pubList.status).toBe(200);
    expect(Array.isArray(pubList.body)).toBe(true);
    expect(pubList.body).toHaveLength(1);
    expect(pubList.headers['x-total-count']).toBe('1');

    const pubDetail = await request(app).get(`/api/v1/schools/${createRes.body.slug}`);
    expect(pubDetail.status).toBe(200);
    expect(pubDetail.body.uniforms).toEqual([]);

    // Hide from customer app
    const hideRes = await request(app)
      .patch(`/api/v1/admin/schools/${createRes.body.id}`)
      .set('Authorization', auth)
      .send({ showInCustomerApp: false });
    expect(hideRes.status).toBe(200);
    expect(hideRes.body.name).toBe('Cambridge Heights School');

    expect((await request(app).get(`/api/v1/schools/${createRes.body.slug}`)).status).toBe(404);
    expect((await request(app).get('/api/v1/admin/schools').set('Authorization', auth)).body).toHaveLength(1);

    // Soft delete
    expect(
      (await request(app).delete(`/api/v1/admin/schools/${createRes.body.id}`).set('Authorization', auth)).status
    ).toBe(204);
    expect(
      (await request(app).get(`/api/v1/admin/schools/${createRes.body.id}`).set('Authorization', auth)).status
    ).toBe(404);
  });

  it('rejects insecure logoUrl, invalid board, invalid classLevels, and bad UUID', async () => {
    const { app, tokenFor } = makeSchoolsApp();
    const auth = `Bearer ${tokenFor('admin')}`;

    const badBodies = [
      { name: 'Test School', board: 'CBSE', logoUrl: 'file:///storage/logo.png' },
      { name: 'Test School', board: 'CBSE', logoUrl: 'http://insecure.test/logo.png' },
      { name: 'Test School', board: 'UNKNOWN' },
      { name: 'Test School', board: 'CBSE', classLevels: ['Class 99'] },
    ];
    for (const body of badBodies) {
      const res = await request(app).post('/api/v1/admin/schools').set('Authorization', auth).send(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }

    const badId = await request(app).get('/api/v1/admin/schools/not-a-uuid').set('Authorization', auth);
    expect(badId.status).toBe(400);
    expect(badId.body.code).toBe('VALIDATION_ERROR');
  });
});
