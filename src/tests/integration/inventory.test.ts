import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { InventoryService } from '../../services/inventoryService';
import { InventoryController } from '../../controllers/InventoryController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import { AppError } from '../../utils/AppError';
import type { InventoryStore, LowStockItemRow } from '../../repositories/InventoryRepository';

function makeInventoryApp() {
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

  const variantId = randomUUID();
  let stock = 5;
  const reserved = 2;

  const store: InventoryStore = {
    adjustStock: async (id, delta, reason, actorId) => {
      if (id !== variantId) throw new AppError(404, 'NOT_FOUND', 'Variant not found');
      if (delta < 0 && stock - reserved < Math.abs(delta)) {
        throw new AppError(409, 'OUT_OF_STOCK', 'Insufficient unreserved stock');
      }
      stock += delta;
      return {
        movement: {
          id: randomUUID(),
          variantId: id,
          delta,
          reason,
          orderId: null,
          actorId,
          createdAt: new Date(),
        },
        stock,
        reserved,
      };
    },
    listLowStock: async () => {
      const items: LowStockItemRow[] = [
        {
          id: variantId,
          variantId,
          name: 'White Half Sleeve Shirt',
          school: 'Greenfield',
          size: '26',
          unitsLeft: stock - reserved,
        },
      ];
      return { items, total: items.length };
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
  const inventoryController = new InventoryController(new InventoryService(store));
  const healthController = new HealthController(new HealthService({ ping: vi.fn().mockResolvedValue(true) }));
  const app = createApp(config, { healthController, authMiddleware, inventoryController });

  const tokenFor = (role: 'customer' | 'staff' | 'admin') =>
    signAccessToken(users[role].id, role, secret, 900);

  return { app, variantId, users, tokenFor };
}

describe('Module 6 Inventory HTTP integration', () => {
  it('enforces RBAC on stock-adjustments and low-stock', async () => {
    const { app, variantId, tokenFor } = makeInventoryApp();
    expect((await request(app).get('/api/v1/admin/inventory/low-stock')).status).toBe(401);
    expect(
      (await request(app).get('/api/v1/admin/inventory/low-stock').set('Authorization', `Bearer ${tokenFor('customer')}`)).status
    ).toBe(403);
    expect(
      (await request(app).post(`/api/v1/admin/variants/${variantId}/stock-adjustments`).set('Authorization', `Bearer ${tokenFor('customer')}`).send({ delta: 5, reason: 'Try' })).status
    ).toBe(403);
  });

  it('adjusts stock with actorId, blocks dipping below reserved, and returns docx low-stock shape', async () => {
    const { app, variantId, users, tokenFor } = makeInventoryApp();
    const auth = `Bearer ${tokenFor('staff')}`;

    // Cannot reduce by 4 when only 3 unreserved (stock 5, reserved 2)
    const tooLow = await request(app)
      .post(`/api/v1/admin/variants/${variantId}/stock-adjustments`)
      .set('Authorization', auth)
      .send({ delta: -4, reason: 'Damaged batch' });
    expect(tooLow.status).toBe(409);
    expect(tooLow.body.code).toBe('OUT_OF_STOCK');

    // Valid restock
    const ok = await request(app)
      .post(`/api/v1/admin/variants/${variantId}/stock-adjustments`)
      .set('Authorization', auth)
      .send({ delta: 10, reason: 'Warehouse delivery' });
    expect(ok.status).toBe(201);
    expect(ok.body.actorId).toBe(users.staff.id);
    expect(ok.body.stock).toBe(15);
    expect(ok.body.reserved).toBe(2);
    expect(ok.body.available).toBe(13);

    // Low-stock list returns bare array + X-Total-Count
    const low = await request(app)
      .get('/api/v1/admin/inventory/low-stock')
      .set('Authorization', auth);
    expect(low.status).toBe(200);
    expect(Array.isArray(low.body)).toBe(true);
    expect(low.headers['x-total-count']).toBe('1');
    expect(low.body[0]).toMatchObject({
      id: variantId,
      variantId,
      name: 'White Half Sleeve Shirt',
      school: 'Greenfield',
      size: '26',
      unitsLeft: 13,
    });
  });

  it('rejects delta: 0, float delta, short reason, and bad UUID', async () => {
    const { app, variantId, tokenFor } = makeInventoryApp();
    const auth = `Bearer ${tokenFor('admin')}`;

    for (const body of [
      { delta: 0, reason: 'No-op' },
      { delta: 1.5, reason: 'Float delta' },
      { delta: 5, reason: 'x' },
    ]) {
      const res = await request(app)
        .post(`/api/v1/admin/variants/${variantId}/stock-adjustments`)
        .set('Authorization', auth)
        .send(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }

    const badId = await request(app)
      .post('/api/v1/admin/variants/not-uuid/stock-adjustments')
      .set('Authorization', auth)
      .send({ delta: 5, reason: 'Valid reason' });
    expect(badId.status).toBe(400);
  });
});
