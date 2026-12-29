import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Address, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { UserService } from '../../services/userService';
import { UserController } from '../../controllers/UserController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type { ProfileUserRecord, UserStore } from '../../repositories/UserRepository';

function makeUserApp() {
  const secret = 'a'.repeat(40);
  const custA: User = {
    id: randomUUID(), name: 'Asha', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543210', email: null,
    role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
  };
  const custB: User = {
    id: randomUUID(), name: 'Ravi', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543211', email: null,
    role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
  };
  const users = [custA, custB];
  let addresses: Address[] = [];

  const toProfile = (u: User): ProfileUserRecord => ({ ...u, userSchools: [] });
  const store: UserStore = {
    getProfile: async (id) => { const u = users.find((x) => x.id === id); return u ? toProfile(u) : null; },
    findEmailOwner: async () => null,
    countValidPublicSchools: async () => 0,
    updateProfile: async (id, data) => {
      const u = users.find((x) => x.id === id)!;
      if (data.name) u.name = data.name;
      if (data.email !== undefined) u.email = data.email;
      return toProfile(u);
    },
    listAddresses: async (uid) => addresses.filter((a) => a.userId === uid),
    createAddress: async (uid, data) => {
      const row: Address = {
        id: randomUUID(), userId: uid, name: data.name, phone: data.phone, line: data.line,
        city: data.city, state: data.state, pincode: data.pincode, isDefault: true,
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
      const len = addresses.length;
      addresses = addresses.filter((a) => !(a.id === aid && a.userId === uid));
      return addresses.length < len;
    },
    getCartItems: async () => [],
    saveCartItems: async () => [],
    findExistingVariantIds: async () => new Set(),
    getWishlistProducts: async () => [],
    replaceWishlist: async () => [],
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
    findActiveById: async (id) => users.find((u) => u.id === id) ?? null,
  });
  const userController = new UserController(new UserService(store));
  const healthController = new HealthController(new HealthService({ ping: vi.fn().mockResolvedValue(true) }));
  const app = createApp(config, { healthController, authMiddleware, userController });

  return {
    app,
    tokenA: signAccessToken(custA.id, 'customer', secret, 900),
    tokenB: signAccessToken(custB.id, 'customer', secret, 900),
  };
}

describe('Module 7 User HTTP integration', () => {
  it('requires authentication on all /api/v1/user/* routes', async () => {
    const { app } = makeUserApp();
    expect((await request(app).get('/api/v1/user/profile')).status).toBe(401);
    expect((await request(app).get('/api/v1/user/addresses')).status).toBe(401);
    expect((await request(app).get('/api/v1/user/cart')).status).toBe(401);
    expect((await request(app).get('/api/v1/user/wishlist')).status).toBe(401);
  });

  it('enforces IDOR isolation between Customer A and Customer B addresses', async () => {
    const { app, tokenA, tokenB } = makeUserApp();

    const created = await request(app)
      .post('/api/v1/user/addresses')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Home', phone: '9876543210', line: 'Plot 14 Dwarka', city: 'New Delhi', state: 'Delhi', pincode: '110075',
      });
    expect(created.status).toBe(201);

    // Customer B cannot see, update, or delete Customer A's address
    const listB = await request(app).get('/api/v1/user/addresses').set('Authorization', `Bearer ${tokenB}`);
    expect(listB.body).toEqual([]);

    const editB = await request(app)
      .put(`/api/v1/user/addresses/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        name: 'Steal', phone: '9876543210', line: 'Plot 99', city: 'Delhi', state: 'Delhi', pincode: '110001',
      });
    expect(editB.status).toBe(404);

    const delB = await request(app)
      .delete(`/api/v1/user/addresses/${created.body.id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(delB.status).toBe(404);
  });

  it('rejects invalid pincode, zero qty, and ignores role mass assignment on profile', async () => {
    const { app, tokenA } = makeUserApp();
    const auth = `Bearer ${tokenA}`;

    const badPin = await request(app).post('/api/v1/user/addresses').set('Authorization', auth).send({
      name: 'Home', phone: '9876543210', line: 'Plot 14', city: 'Delhi', state: 'Delhi', pincode: '01234',
    });
    expect(badPin.status).toBe(400);

    const badQty = await request(app).put('/api/v1/user/cart').set('Authorization', auth).send({
      items: [{ variantId: randomUUID(), qty: 0 }],
    });
    expect(badQty.status).toBe(400);

    const profileRes = await request(app).put('/api/v1/user/profile').set('Authorization', auth).send({
      name: 'Asha Updated',
      role: 'admin',
    });
    expect(profileRes.status).toBe(200);
    expect(profileRes.body.name).toBe('Asha Updated');
    expect(profileRes.body.role).toBe('customer');
  });
});
