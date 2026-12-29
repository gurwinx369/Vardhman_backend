import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Address, OrderStatus, Setting, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { OrderService } from '../../services/orderService';
import { OrderController } from '../../controllers/OrderController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type {
  CreateOrderTransactionInput,
  OrderStore,
  OrderWithDetails,
  PricedVariantRecord,
  RecentOrderRecord,
  UpdateOrderStatusTransactionInput,
} from '../../repositories/OrderRepository';
import { AppError } from '../../utils/AppError';

function makeOrderApp() {
  const secret = 'a'.repeat(40);
  const users: Record<'customerA' | 'customerB' | 'admin', User> = {
    customerA: {
      id: randomUUID(), name: 'Parent A', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543210', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    customerB: {
      id: randomUUID(), name: 'Parent B', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543211', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    admin: {
      id: randomUUID(), name: 'Admin', username: null, googleSub: null, emailVerifiedAt: null, phone: null, email: 'admin@v.test',
      role: 'admin', passwordHash: 'h', active: true, createdAt: new Date(), updatedAt: new Date(),
    },
  };

  const addressA: Address = {
    id: randomUUID(),
    userId: users.customerA.id,
    name: 'Parent A',
    phone: '+919876543210',
    line: '12 MG Road',
    city: 'Jaipur',
    state: 'RJ',
    pincode: '302001',
    isDefault: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const variantId = randomUUID();
  const variants: PricedVariantRecord[] = [
    {
      id: variantId,
      productId: randomUUID(),
      size: '28',
      sizeSortOrder: 1,
      color: 'White',
      sku: 'SHIRT-28-W',
      price: 45000, // ₹450
      mrp: 50000,
      stock: 20,
      reserved: 0,
      lowStockThreshold: 3,
      createdAt: new Date(),
      updatedAt: new Date(),
      product: {
        id: randomUUID(),
        name: 'DPS White Shirt',
        slug: 'dps-white-shirt',
        schoolId: randomUUID(),
        categoryId: randomUUID(),
        gender: 'Unisex',
        fabric: null,
        fit: null,
        care: null,
        classMin: null,
        classMax: null,
        sizeChartJson: null,
        description: null,
        minPrice: 45000,
        badge: null,
        featured: false,
        draft: false,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        school: {
          id: randomUUID(),
          name: 'Delhi Public School',
          shortName: 'DPS',
          showInCustomerApp: true,
          deletedAt: null,
        },
        images: [],
      },
    },
  ];

  const settings: Setting = {
    id: 1,
    deliveryFee: 5000, // ₹50
    freeDeliveryAbove: 100000, // ₹1000
    exchangeDays: 7,
    dailyRevenueTarget: 0,
    shopContactPhone: '+919876500001',
    updatedAt: new Date(),
  };

  const orders: OrderWithDetails[] = [];
  let seq = 1001;

  const store: OrderStore = {
    getPricedVariants: async (ids) => variants.filter((v) => ids.includes(v.id)),
    getSettings: async () => settings,
    findUserAddress: async (uid, aid) => (addressA.userId === uid && addressA.id === aid ? addressA : null),
    findActorPhone: async () => '+919876500099',
    findByIdempotencyKey: async (uid, key) =>
      orders.find((o) => o.userId === uid && o.idempotencyKey === key) ?? null,
    createOrderAtomic: async (input: CreateOrderTransactionInput) => {
      const now = new Date();
      const id = randomUUID();
      const order: OrderWithDetails = {
        id,
        number: `VU-${seq++}`,
        userId: input.userId,
        status: 'placed',
        subtotal: input.subtotalPaise,
        discount: input.discountPaise,
        deliveryFee: input.deliveryFeePaise,
        total: input.totalPaise,
        paymentMethod: input.paymentMethod,
        paymentStatus: 'pending',
        addressSnapshot: input.addressSnapshot as unknown as OrderWithDetails['addressSnapshot'],
        couponCode: input.couponCode ?? null,
        courier: null,
        trackingNumber: null,
        eta: null,
        cancelReason: null,
        deliveryDateTime: null,
        adminContactPhone: null,
        acceptedAt: null,
        acceptedById: null,
        rejectedAt: null,
        rejectedById: null,
        idempotencyKey: input.idempotencyKey,
        createdAt: now,
        updatedAt: now,
        items: input.orderItems.map((it) => ({ id: randomUUID(), orderId: id, ...it })),
        events: [
          { id: randomUUID(), orderId: id, status: 'placed', note: 'Order placed', actorId: input.userId, createdAt: now },
        ],
      };
      orders.push(order);
      return { order, created: true };
    },
    listCustomerOrders: async (uid, status: OrderStatus | undefined, skip, take) => {
      const filtered = orders.filter((o) => o.userId === uid && (!status || o.status === status));
      return { items: filtered.slice(skip, skip + take), total: filtered.length };
    },
    findCustomerOrderById: async (uid, oid) => orders.find((o) => o.userId === uid && o.id === oid) ?? null,
    listRecentOrders: async (limit): Promise<RecentOrderRecord[]> =>
      orders.slice(0, limit).map((o) => ({
        ...o,
        items: o.items.map((it) => ({
          ...it,
          variant: { product: { school: { name: 'Delhi Public School', shortName: 'DPS' } } },
        })),
      })),
    listAdminOrders: async (filter) => {
      const filtered = orders.filter((o) => !filter.status || o.status === filter.status);
      return { items: filtered.slice(filter.skip, filter.skip + filter.take), total: filtered.length };
    },
    findAdminOrderById: async (oid) => orders.find((o) => o.id === oid) ?? null,
    transitionOrderStatus: async (input: UpdateOrderStatusTransactionInput) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      o.status = input.nextStatus;
      if (input.markCodPaid) o.paymentStatus = 'paid';
      o.events.push({
        id: randomUUID(),
        orderId: o.id,
        status: input.nextStatus,
        note: input.note ?? null,
        actorId: input.actorId,
        createdAt: new Date(),
      });
      return o;
    },
    acceptOrderAtomic: async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      if (o.status !== 'placed') throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Already decided');
      o.status = 'accepted';
      o.deliveryDateTime = input.deliveryDateTime;
      o.adminContactPhone = input.adminContactPhone;
      o.acceptedAt = new Date();
      o.acceptedById = input.actorId;
      o.events.push({ id: randomUUID(), orderId: o.id, status: 'accepted', note: input.note ?? 'Order accepted', actorId: input.actorId, createdAt: new Date() });
      return o;
    },
    rejectOrderAtomic: async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      if (o.status !== 'placed') throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Already decided');
      o.status = 'rejected';
      o.cancelReason = input.reason;
      o.rejectedAt = new Date();
      o.rejectedById = input.actorId;
      o.events.push({ id: randomUUID(), orderId: o.id, status: 'rejected', note: input.reason, actorId: input.actorId, createdAt: new Date() });
      return o;
    },
    markPaymentNeedsManualRefund: async () => undefined,
  };

  const couponValidator = {
    validateAndComputeCouponDiscount: async () => {
      throw new AppError(422, 'COUPON_INVALID', 'Invalid coupon');
    },
  };
  const cartService = {
    saveCart: vi.fn(async () => ({ items: [], subtotal: 0, itemCount: 0, hasStockIssues: false })),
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
  const orderController = new OrderController(new OrderService(store, couponValidator, cartService));
  const healthController = new HealthController(new HealthService({ ping: vi.fn().mockResolvedValue(true) }));
  const app = createApp(config, { healthController, authMiddleware, orderController });

  return {
    app,
    addressA,
    variantId,
    tokenA: signAccessToken(users.customerA.id, 'customer', secret, 900),
    tokenB: signAccessToken(users.customerB.id, 'customer', secret, 900),
    adminToken: signAccessToken(users.admin.id, 'admin', secret, 900),
  };
}

describe('Module 9 Orders HTTP integration', () => {
  it('enforces authentication (401) and admin RBAC (403)', async () => {
    const { app, tokenA } = makeOrderApp();
    const oid = randomUUID();

    // Unauthenticated
    expect((await request(app).post('/api/v1/checkout/quote').send({})).status).toBe(401);
    expect((await request(app).post('/api/v1/orders').send({})).status).toBe(401);
    expect((await request(app).get('/api/v1/orders')).status).toBe(401);
    expect((await request(app).get(`/api/v1/orders/${oid}`)).status).toBe(401);
    expect((await request(app).post(`/api/v1/orders/${oid}/reorder`)).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/orders/recent')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/orders')).status).toBe(401);
    expect((await request(app).get(`/api/v1/admin/orders/${oid}`)).status).toBe(401);
    expect((await request(app).patch(`/api/v1/admin/orders/${oid}/status`).send({ status: 'packed' })).status).toBe(401);

    // Customer denied on admin routes
    const authA = `Bearer ${tokenA}`;
    expect((await request(app).get('/api/v1/admin/orders/recent').set('Authorization', authA)).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/orders').set('Authorization', authA)).status).toBe(403);
    expect((await request(app).get(`/api/v1/admin/orders/${oid}`).set('Authorization', authA)).status).toBe(403);
    expect((await request(app).patch(`/api/v1/admin/orders/${oid}/status`).set('Authorization', authA).send({ status: 'packed' })).status).toBe(403);
  });

  it('validates Idempotency-Key and request payloads', async () => {
    const { app, tokenA, adminToken, addressA, variantId } = makeOrderApp();
    const authA = `Bearer ${tokenA}`;
    const validBody = {
      items: [{ variantId, qty: 1 }],
      addressId: addressA.id,
      paymentMethod: 'cod',
    };

    // Missing / short / bad-char Idempotency-Key
    expect((await request(app).post('/api/v1/orders').set('Authorization', authA).send(validBody)).status).toBe(400);
    expect((await request(app).post('/api/v1/orders').set('Authorization', authA).set('Idempotency-Key', 'short').send(validBody)).status).toBe(400);
    expect((await request(app).post('/api/v1/orders').set('Authorization', authA).set('Idempotency-Key', 'bad key with spaces!').send(validBody)).status).toBe(400);

    // Body validation errors
    expect((await request(app).post('/api/v1/orders').set('Authorization', authA).set('Idempotency-Key', 'valid-key-1').send({ ...validBody, items: [] })).status).toBe(400);
    expect((await request(app).post('/api/v1/orders').set('Authorization', authA).set('Idempotency-Key', 'valid-key-2').send({ ...validBody, items: [{ variantId, qty: 0 }] })).status).toBe(400);
    expect((await request(app).post('/api/v1/orders').set('Authorization', authA).set('Idempotency-Key', 'valid-key-3').send({ ...validBody, items: [{ variantId, qty: 51 }] })).status).toBe(400);
    expect((await request(app).post('/api/v1/orders').set('Authorization', authA).set('Idempotency-Key', 'valid-key-4').send({ ...validBody, addressId: 'not-a-uuid' })).status).toBe(400);
    expect((await request(app).post('/api/v1/orders').set('Authorization', authA).set('Idempotency-Key', 'valid-key-5').send({ ...validBody, paymentMethod: 'crypto' })).status).toBe(400);

    // Invalid status update
    expect(
      (await request(app).patch(`/api/v1/admin/orders/${randomUUID()}/status`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'bogus' })).status
    ).toBe(400);
  });

  it('handles route precedence, idempotent retry, tampered pricing, IDOR, lifecycle, and bare JSON pagination', async () => {
    const { app, tokenA, tokenB, adminToken, addressA, variantId } = makeOrderApp();
    const authA = `Bearer ${tokenA}`;
    const authB = `Bearer ${tokenB}`;
    const authAdmin = `Bearer ${adminToken}`;

    // Route precedence: /recent is not swallowed by /:id
    const recentEmpty = await request(app).get('/api/v1/admin/orders/recent').set('Authorization', authAdmin);
    expect(recentEmpty.status).toBe(200);
    expect(Array.isArray(recentEmpty.body)).toBe(true);

    // Tampered price ignored + Idempotent retry 201 -> 200
    const createRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', authA)
      .set('Idempotency-Key', 'retry-key-1234')
      .send({
        items: [{ variantId, qty: 2, price: 1 }],
        addressId: addressA.id,
        paymentMethod: 'cod',
        price: 1,
        total: 1,
        status: 'delivered',
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.number).toMatch(/^VU-\d+$/);
    expect(createRes.body.subtotal).toBe(900);
    expect(createRes.body.deliveryFee).toBe(50);
    expect(createRes.body.total).toBe(950);
    expect(createRes.body.status).toBe('placed');

    const retryRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', authA)
      .set('Idempotency-Key', 'retry-key-1234')
      .send({
        items: [{ variantId, qty: 2 }],
        addressId: addressA.id,
        paymentMethod: 'cod',
      });
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.id).toBe(createRes.body.id);
    expect(retryRes.body.number).toBe(createRes.body.number);

    // Customer IDOR isolation -> 404
    expect((await request(app).get(`/api/v1/orders/${createRes.body.id}`).set('Authorization', authB)).status).toBe(404);
    expect((await request(app).post(`/api/v1/orders/${createRes.body.id}/reorder`).set('Authorization', authB)).status).toBe(404);

    // Bare arrays + X-Total-Count
    const custList = await request(app).get('/api/v1/orders').set('Authorization', authA);
    expect(custList.status).toBe(200);
    expect(Array.isArray(custList.body)).toBe(true);
    expect(custList.headers['x-total-count']).toBe('1');

    const adminList = await request(app).get('/api/v1/admin/orders?status=new').set('Authorization', authAdmin);
    expect(adminList.status).toBe(200);
    expect(Array.isArray(adminList.body)).toBe(true);
    expect(adminList.headers['x-total-count']).toBe('1');
    expect(adminList.body[0].status).toBe('new');

    // Admin recent shows placed as "new"
    const recent = await request(app).get('/api/v1/admin/orders/recent').set('Authorization', authAdmin);
    expect(recent.status).toBe(200);
    expect(recent.body[0].status).toBe('new');

    // Direct PATCH /status with accepted/rejected must be rejected (400)
    expect(
      (await request(app).patch(`/api/v1/admin/orders/${createRes.body.id}/status`).set('Authorization', authAdmin).send({ status: 'accepted' })).status
    ).toBe(400);
    expect(
      (await request(app).patch(`/api/v1/admin/orders/${createRes.body.id}/status`).set('Authorization', authAdmin).send({ status: 'rejected' })).status
    ).toBe(400);

    // Invalid jump -> 409
    const badJump = await request(app)
      .patch(`/api/v1/admin/orders/${createRes.body.id}/status`)
      .set('Authorization', authAdmin)
      .send({ status: 'delivered' });
    expect(badJump.status).toBe(409);
    expect(badJump.body.code).toBe('INVALID_STATUS_TRANSITION');

    // Accept with future deliveryDateTime -> 200 & visible on customer GET /orders/:id
    const deliveryIso = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const accRes = await request(app)
      .post(`/api/v1/admin/orders/${createRes.body.id}/accept`)
      .set('Authorization', authAdmin)
      .send({ deliveryDateTime: deliveryIso });
    expect(accRes.status).toBe(200);
    expect(accRes.body.status).toBe('accepted');
    expect(accRes.body.adminContactPhone).toBe('+919876500001');

    const custView = await request(app).get(`/api/v1/orders/${createRes.body.id}`).set('Authorization', authA);
    expect(custView.status).toBe(200);
    expect(custView.body.deliveryDateTime).toBe(deliveryIso);
    expect(custView.body.adminContactPhone).toBe('+919876500001');

    // Double-decision (reject after accept) -> 409
    const rejAfterAcc = await request(app)
      .post(`/api/v1/admin/orders/${createRes.body.id}/reject`)
      .set('Authorization', authAdmin)
      .send({ reason: 'Changed mind' });
    expect(rejAfterAcc.status).toBe(409);

    // Full forward lifecycle
    for (const status of ['packed', 'shipped', 'out-for-delivery', 'delivered']) {
      const r = await request(app)
        .patch(`/api/v1/admin/orders/${createRes.body.id}/status`)
        .set('Authorization', authAdmin)
        .send({ status });
      expect(r.status).toBe(200);
      expect(r.body.status).toBe(status);
      if (status === 'delivered') {
        expect(r.body.paymentStatus).toBe('paid');
      }
    }

    // Separate order rejected with valid reason -> 200; short reason -> 400
    const rejOrder = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', authA)
      .set('Idempotency-Key', 'reject-order-key-1')
      .send({ items: [{ variantId, qty: 1 }], addressId: addressA.id, paymentMethod: 'cod' });
    expect(rejOrder.status).toBe(201);
    expect(
      (await request(app).post(`/api/v1/admin/orders/${rejOrder.body.id}/reject`).set('Authorization', authAdmin).send({ reason: 'No' })).status
    ).toBe(400);
    const rejRes = await request(app)
      .post(`/api/v1/admin/orders/${rejOrder.body.id}/reject`)
      .set('Authorization', authAdmin)
      .send({ reason: 'Item out of stock' });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.status).toBe('rejected');
    expect(rejRes.body.cancelReason).toBe('Item out of stock');
  });
});
