import { randomUUID } from 'crypto';
import { describe, expect, it } from 'vitest';
import type { Address } from '@prisma/client';
import type { CartItemWithDetails, ProfileUserRecord, UserStore } from '../../repositories/UserRepository';
import { UserService } from '../../services/userService';

function createHarness() {
  const userId = randomUUID();
  const variantId = randomUUID();
  const productId = randomUUID();
  const otherUserId = randomUUID();
  const schoolId = randomUUID();

  let profile: ProfileUserRecord = {
    id: userId, name: 'Asha', username: null, googleSub: null, emailVerifiedAt: null, email: 'asha@v.test', phone: '+919876543210',
    role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    userSchools: [],
  };
  let addresses: Address[] = [];
  let cartRows: Array<{ variantId: string; qty: number }> = [];
  let variantPricePaise = 44900;
  let variantStock = 10;
  let variantReserved = 0;

  const toCartDetails = (): CartItemWithDetails[] =>
    cartRows.map((c) => ({
      variantId: c.variantId,
      qty: c.qty,
      variant: {
        id: c.variantId, productId, size: '26', sizeSortOrder: 1, color: 'White', sku: 'VSU-1',
        price: variantPricePaise, mrp: 52000, stock: variantStock, reserved: variantReserved,
        lowStockThreshold: 5, createdAt: new Date(), updatedAt: new Date(),
        product: {
          id: productId, schoolId, categoryId: randomUUID(), name: 'Shirt', shortName: 'Shirt',
          description: null, fabric: null, care: null, specs: {}, features: [], gender: 'Unisex',
          classLevels: [], draft: false, inSet: false, deletedAt: null, createdAt: new Date(), updatedAt: new Date(),
          school: { shortName: 'GPS', name: 'Greenfield', showInCustomerApp: true, deletedAt: null },
          images: [],
        },
      },
    }));

  const store: UserStore = {
    getProfile: async (id) => (id === userId ? profile : null),
    findEmailOwner: async (email) => (email === 'taken@v.test' ? { id: otherUserId } : email === profile.email ? { id: userId } : null),
    countValidPublicSchools: async (ids) => ids.filter((id) => id === schoolId).length,
    updateProfile: async (_id, data) => {
      if (data.name !== undefined) profile.name = data.name;
      if (data.email !== undefined) profile.email = data.email;
      return profile;
    },
    listAddresses: async (uid) => addresses.filter((a) => a.userId === uid),
    createAddress: async (uid, data) => {
      const makeDefault = addresses.filter((a) => a.userId === uid).length === 0 || Boolean(data.isDefault);
      if (makeDefault) addresses.filter((a) => a.userId === uid).forEach((a) => (a.isDefault = false));
      const row: Address = {
        id: randomUUID(), userId: uid, name: data.name, phone: data.phone, line: data.line,
        city: data.city, state: data.state, pincode: data.pincode, isDefault: makeDefault,
        createdAt: new Date(), updatedAt: new Date(),
      };
      addresses.push(row);
      return row;
    },
    updateAddress: async (uid, aid, data) => {
      const row = addresses.find((a) => a.id === aid && a.userId === uid);
      if (!row) return null;
      Object.assign(row, data);
      return row;
    },
    deleteAddress: async (uid, aid) => {
      const before = addresses.length;
      addresses = addresses.filter((a) => !(a.id === aid && a.userId === uid));
      return addresses.length < before;
    },
    getCartItems: async () => toCartDetails(),
    findExistingVariantIds: async (ids) => new Set(ids.filter((id) => id === variantId)),
    saveCartItems: async (_uid, items, merge) => {
      if (!merge) {
        cartRows = items;
      } else {
        const map = new Map(cartRows.map((c) => [c.variantId, c.qty]));
        for (const it of items) map.set(it.variantId, Math.min(50, (map.get(it.variantId) ?? 0) + it.qty));
        cartRows = [...map.entries()].map(([variantId, qty]) => ({ variantId, qty }));
      }
      return toCartDetails();
    },
    getWishlistProducts: async () => [],
    replaceWishlist: async () => [],
  };

  return {
    userId, otherUserId, variantId, schoolId, store,
    service: new UserService(store),
    setVariantPrice: (paise: number) => { variantPricePaise = paise; },
    setVariantStock: (stock: number, reserved = 0) => { variantStock = stock; variantReserved = reserved; },
  };
}

describe('UserService', () => {
  it('merges guest cart, recalculates live price, and flags stock issues', async () => {
    const h = createHarness();
    await h.service.saveCart(h.userId, { items: [{ variantId: h.variantId, qty: 2 }], merge: false });
    const merged = await h.service.saveCart(h.userId, { items: [{ variantId: h.variantId, qty: 3 }], merge: true });

    expect(merged.items[0].qty).toBe(5);
    expect(merged.subtotal).toBe(5 * 449);
    expect(merged.hasStockIssues).toBe(false);

    // Price increases and stock drops below qty
    h.setVariantPrice(50000);
    h.setVariantStock(4, 1); // 3 available
    const refreshed = await h.service.getCart(h.userId);
    expect(refreshed.items[0].price).toBe(500);
    expect(refreshed.subtotal).toBe(2500);
    expect(refreshed.items[0].available).toBe(3);
    expect(refreshed.items[0].exceedsStock).toBe(true);
    expect(refreshed.hasStockIssues).toBe(true);
  });

  it('rejects duplicate email owned by another user and isolates addresses', async () => {
    const h = createHarness();
    await expect(h.service.updateProfile(h.userId, { email: 'taken@v.test' })).rejects.toMatchObject({
      statusCode: 400,
    });

    const a1 = await h.service.createAddress(h.userId, {
      name: 'Home', phone: '+919876543210', line: 'Plot 14 Dwarka', city: 'New Delhi', state: 'Delhi', pincode: '110075',
    });
    expect(a1.isDefault).toBe(true);

    await expect(
      h.service.updateAddress(h.otherUserId, a1.id, {
        name: 'Hijack', phone: '+919876543210', line: 'Elsewhere 1', city: 'Delhi', state: 'Delhi', pincode: '110001',
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.deleteAddress(h.otherUserId, a1.id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('rejects non-serviceable pincode on createAddress and updateAddress when checker is wired', async () => {
    const h = createHarness();
    const { AppError } = await import('../../utils/AppError');
    const checker = {
      isServiceable: async (p: string) => p === '151001',
      assertServiceable: async (p: string) => {
        if (p !== '151001') {
          throw new AppError(422, 'PINCODE_NOT_SERVICEABLE', 'Not serviceable');
        }
      },
    };
    const svc = new UserService(h.store, checker);

    await expect(
      svc.createAddress(h.userId, {
        name: 'Delhi Home', phone: '+919876543210', line: 'Connaught Place', city: 'Delhi', state: 'Delhi', pincode: '110001',
      })
    ).rejects.toMatchObject({ statusCode: 422, code: 'PINCODE_NOT_SERVICEABLE' });

    const ok = await svc.createAddress(h.userId, {
      name: 'Bathinda Home', phone: '+919876543210', line: 'Model Town Phase 1', city: 'Bathinda', state: 'Punjab', pincode: '151001',
    });
    expect(ok.pincode).toBe('151001');

    await expect(
      svc.updateAddress(h.userId, ok.id, {
        name: 'Bathinda Home', phone: '+919876543210', line: 'Model Town Phase 1', city: 'Delhi', state: 'Delhi', pincode: '110001',
      })
    ).rejects.toMatchObject({ statusCode: 422, code: 'PINCODE_NOT_SERVICEABLE' });
  });
});
