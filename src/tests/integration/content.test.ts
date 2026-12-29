import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Banner, Coupon, Setting, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { ContentService } from '../../services/contentService';
import { ContentController } from '../../controllers/ContentController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type { ContentStore } from '../../repositories/ContentRepository';

function makeContentApp() {
  const secret = 'a'.repeat(40);
  const users: Record<'customer' | 'admin', User> = {
    customer: {
      id: randomUUID(), name: 'Cust', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543210', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    admin: {
      id: randomUUID(), name: 'Admin', username: null, googleSub: null, emailVerifiedAt: null, phone: null, email: 'admin@v.test',
      role: 'admin', passwordHash: 'h', active: true, createdAt: new Date(), updatedAt: new Date(),
    },
  };

  const coupons: Coupon[] = [];
  const banners: Banner[] = [];
  let settings: Setting = {
    id: 1, deliveryFee: 4000, freeDeliveryAbove: 99900, exchangeDays: 7, dailyRevenueTarget: 2500000, shopContactPhone: null, updatedAt: new Date(),
  };

  const store: ContentStore = {
    listCoupons: async () => ({ items: coupons, total: coupons.length }),
    findCouponById: async (id) => coupons.find((c) => c.id === id) ?? null,
    findCouponByCode: async (code) => coupons.find((c) => c.code === code) ?? null,
    countCouponRedemptions: async () => 0,
    createCoupon: async (d) => {
      const c: Coupon = { id: randomUUID(), ...d, createdAt: new Date(), updatedAt: new Date() };
      coupons.push(c);
      return c;
    },
    updateCoupon: async (id, d) => {
      const c = coupons.find((x) => x.id === id)!;
      Object.assign(c, d);
      return c;
    },
    listBundles: async () => ({ items: [], total: 0 }),
    findBundleById: async () => null,
    countActiveProducts: async () => 0,
    findActiveSchool: async () => null,
    createBundle: async () => { throw new Error('unused'); },
    updateBundle: async () => { throw new Error('unused'); },
    listBanners: async (pub) => banners.filter((b) => !pub || b.active),
    findBannerById: async (id) => banners.find((b) => b.id === id) ?? null,
    createBanner: async (d) => {
      const b: Banner = { id: randomUUID(), ...d, createdAt: new Date(), updatedAt: new Date() };
      banners.push(b);
      return b;
    },
    updateBanner: async (id, d) => {
      const b = banners.find((x) => x.id === id)!;
      Object.assign(b, d);
      return b;
    },
    getSettings: async () => settings,
    updateSettings: async (d) => {
      settings = { ...settings, ...d, updatedAt: new Date() };
      return settings;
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
  const contentController = new ContentController(new ContentService(store));
  const healthController = new HealthController(new HealthService({ ping: vi.fn().mockResolvedValue(true) }));
  const app = createApp(config, { healthController, authMiddleware, contentController });

  return {
    app,
    customerToken: signAccessToken(users.customer.id, 'customer', secret, 900),
    adminToken: signAccessToken(users.admin.id, 'admin', secret, 900),
  };
}

describe('Module 8 Content HTTP integration', () => {
  it('enforces RBAC on admin content routes and hides dailyRevenueTarget on public settings', async () => {
    const { app, customerToken, adminToken } = makeContentApp();

    expect((await request(app).get('/api/v1/admin/coupons')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/coupons').set('Authorization', `Bearer ${customerToken}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/settings').set('Authorization', `Bearer ${customerToken}`)).status).toBe(403);

    const pubSettings = await request(app).get('/api/v1/settings');
    expect(pubSettings.status).toBe(200);
    expect(pubSettings.body).toEqual({ deliveryFee: 40, freeDeliveryAbove: 999, exchangeDays: 7 });
    expect(pubSettings.body.dailyRevenueTarget).toBeUndefined();

    const admSettings = await request(app).get('/api/v1/admin/settings').set('Authorization', `Bearer ${adminToken}`);
    expect(admSettings.status).toBe(200);
    expect(admSettings.body.dailyRevenueTarget).toBe(25000);
  });

  it('rejects insecure banner URL, percent > 100, and bundle price > mrp', async () => {
    const { app, adminToken } = makeContentApp();
    const auth = `Bearer ${adminToken}`;

    expect(
      (await request(app).post('/api/v1/admin/banners').set('Authorization', auth).send({
        imageUrl: 'http://insecure.test/b.jpg', title: 'T', alt: 'A',
      })).status
    ).toBe(400);

    expect(
      (await request(app).post('/api/v1/admin/coupons').set('Authorization', auth).send({
        code: 'OVER', type: 'percent', value: 150,
        validFrom: '2026-12-01', validUntil: '2027-01-01',
      })).status
    ).toBe(400);

    expect(
      (await request(app).post('/api/v1/admin/bundles').set('Authorization', auth).send({
        name: 'Bad Set', price: 2000, mrp: 1500, items: [{ productId: randomUUID(), qty: 1 }],
      })).status
    ).toBe(400);
  });
});
