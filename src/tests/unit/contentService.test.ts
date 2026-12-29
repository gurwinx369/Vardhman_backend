import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Banner, Coupon, Setting } from '@prisma/client';
import type { ContentStore } from '../../repositories/ContentRepository';
import { ContentService } from '../../services/contentService';

function createHarness() {
  const coupons: Coupon[] = [];
  let globalRedemptions = 0;
  let userRedemptions = 0;
  const banners: Banner[] = [];
  let settings: Setting = {
    id: 1,
    deliveryFee: 5000,
    freeDeliveryAbove: 100000,
    exchangeDays: 7,
    dailyRevenueTarget: 5000000,
    shopContactPhone: null,
    updatedAt: new Date(),
  };

  const store: ContentStore = {
    listCoupons: async () => ({ items: coupons, total: coupons.length }),
    findCouponById: async (id) => coupons.find((c) => c.id === id) ?? null,
    findCouponByCode: async (code) => coupons.find((c) => c.code === code) ?? null,
    countCouponRedemptions: async (_cid, uid) => (uid ? userRedemptions : globalRedemptions),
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
    countActiveProducts: async (ids) => ids.length,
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

  const assetAttacher = { markAttached: vi.fn(async () => undefined) };
  const service = new ContentService(store, assetAttacher);
  return {
    service,
    assetAttacher,
    setRedemptions: (g: number, u: number) => {
      globalRedemptions = g;
      userRedemptions = u;
    },
  };
}

describe('ContentService', () => {
  it('computes percent & fixed coupon discounts and enforces maxDiscount/limits/expiry', async () => {
    const h = createHarness();
    const now = new Date('2026-12-24T00:00:00Z');
    const past = new Date('2026-12-01T00:00:00Z');
    const future = new Date('2027-01-31T00:00:00Z');

    await h.service.createCoupon({
      code: 'SAVE20',
      type: 'percent',
      value: 20,
      minOrder: 500,
      maxDiscount: 200,
      usageLimit: 10,
      perUserLimit: 1,
      validFrom: past,
      validUntil: future,
      active: true,
    });

    // 20% of ₹2000 = ₹400, capped at ₹200 (20000 paise)
    const ok = await h.service.validateAndComputeCouponDiscount('save20', 'u1', 200_000, now);
    expect(ok.discountPaise).toBe(20_000);

    // Below minOrder ₹500
    await expect(h.service.validateAndComputeCouponDiscount('SAVE20', 'u1', 40_000, now)).rejects.toMatchObject({
      statusCode: 422,
      code: 'COUPON_INVALID',
    });

    // Per-user limit reached
    h.setRedemptions(1, 1);
    await expect(h.service.validateAndComputeCouponDiscount('SAVE20', 'u1', 100_000, now)).rejects.toMatchObject({
      statusCode: 422,
      code: 'COUPON_INVALID',
    });

    // Expired
    h.setRedemptions(0, 0);
    await expect(
      h.service.validateAndComputeCouponDiscount('SAVE20', 'u1', 100_000, new Date('2028-01-01'))
    ).rejects.toMatchObject({ statusCode: 422, code: 'COUPON_INVALID' });
  });

  it('hides dailyRevenueTarget from public settings and attaches banner images', async () => {
    const h = createHarness();
    const pub = await h.service.getPublicSettings();
    expect(pub).toEqual({ deliveryFee: 50, freeDeliveryAbove: 1000, exchangeDays: 7 });
    expect('dailyRevenueTarget' in pub).toBe(false);

    const adm = await h.service.getAdminSettings();
    expect(adm.dailyRevenueTarget).toBe(50000);

    await h.service.createBanner({
      imageUrl: 'https://cdn.test/banners/hero.webp',
      title: 'Back to School',
      alt: 'Uniform banner',
      sortOrder: 0,
      active: true,
    });
    expect(h.assetAttacher.markAttached).toHaveBeenCalledWith('https://cdn.test/banners/hero.webp');
  });
});
