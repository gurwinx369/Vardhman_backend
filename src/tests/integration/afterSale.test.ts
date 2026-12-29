import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { ExchangeStatus, Payment, Refund, Setting, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { AfterSaleService } from '../../services/afterSaleService';
import { AfterSaleController } from '../../controllers/AfterSaleController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type {
  AfterSaleStore,
  ExchangeWithDetails,
  OrderForAfterSale,
  VariantLookup,
} from '../../repositories/AfterSaleRepository';

function makeAfterSaleApp() {
  const secret = 'a'.repeat(40);
  const users: Record<'custA' | 'custB' | 'staff' | 'admin', User> = {
    custA: {
      id: randomUUID(), name: 'Parent A', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543210', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    custB: {
      id: randomUUID(), name: 'Parent B', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543211', email: null,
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

  const productId = randomUUID();
  const var28 = randomUUID();
  const var30 = randomUUID();
  const variants: VariantLookup[] = [
    {
      id: var28, productId, size: '28', sizeSortOrder: 1, color: 'White', sku: 'S-28',
      price: 50_000, mrp: 60_000, stock: 5, reserved: 1, lowStockThreshold: 2,
      createdAt: new Date(), updatedAt: new Date(),
      product: { id: productId, name: 'White Shirt', draft: false, deletedAt: null },
    },
    {
      id: var30, productId, size: '30', sizeSortOrder: 2, color: 'White', sku: 'S-30',
      price: 50_000, mrp: 60_000, stock: 5, reserved: 0, lowStockThreshold: 2,
      createdAt: new Date(), updatedAt: new Date(),
      product: { id: productId, name: 'White Shirt', draft: false, deletedAt: null },
    },
  ];

  const settings: Setting = {
    id: 1, deliveryFee: 0, freeDeliveryAbove: null, exchangeDays: 7, dailyRevenueTarget: 0, shopContactPhone: null, updatedAt: new Date(),
  };

  const makeOrder = (status: 'placed' | 'delivered', num: string): OrderForAfterSale => {
    const id = randomUUID();
    const itemId = randomUUID();
    const payment: Payment = {
      id: randomUUID(), orderId: id, provider: 'razorpay', gatewayOrderId: `ord_${num}`,
      gatewayPaymentId: `pay_${num}`, amount: 100_000, currency: 'INR', status: 'paid', method: 'upi',
      errorCode: null, errorDescription: null, refundedAmount: 0, needsManualRefund: false,
      capturedAt: new Date(), failedAt: null, expiredAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    return {
      id, number: num, userId: users.custA.id, status, subtotal: 100_000, discount: 0, deliveryFee: 0, total: 100_000,
      paymentMethod: 'upi', paymentStatus: 'paid', addressSnapshot: { name: 'Parent A', city: 'Jaipur' },
      couponCode: null, courier: null, trackingNumber: null, eta: null, cancelReason: null,
      deliveryDateTime: null, adminContactPhone: null, acceptedAt: null, acceptedById: null, rejectedAt: null, rejectedById: null,
      idempotencyKey: `idem-${num}`, createdAt: new Date(), updatedAt: new Date(), payment,
      events: status === 'delivered'
        ? [{ id: randomUUID(), orderId: id, status: 'delivered', note: null, actorId: users.admin.id, createdAt: new Date() }]
        : [],
      items: [
        {
          id: itemId, orderId: id, variantId: var28, nameSnapshot: 'White Shirt', imageSnapshot: null,
          size: '28', schoolSnapshot: 'DPS', price: 50_000, qty: 2,
          variant: { id: var28, productId, size: '28' },
        },
      ],
    };
  };

  const placedOrder = makeOrder('placed', 'VU-2001');
  const deliveredOrder = makeOrder('delivered', 'VU-2002');
  const orders = [placedOrder, deliveredOrder];
  const exchanges: ExchangeWithDetails[] = [];
  const refunds: Refund[] = [];

  const store: AfterSaleStore = {
    getSettings: async () => settings,
    findOrderForCustomer: async (uid, oid) => orders.find((o) => o.userId === uid && o.id === oid) ?? null,
    findOrderById: async (oid) => orders.find((o) => o.id === oid) ?? null,
    cancelOrderAtomic: async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      o.status = 'cancelled';
      o.cancelReason = input.reason;
      return { order: o, needsManualRefund: true };
    },
    findVariantForExchange: async (vid) => variants.find((v) => v.id === vid) ?? null,
    sumActiveExchangeQty: async (oiid) =>
      exchanges.filter((e) => e.orderItemId === oiid).reduce((s, e) => s + e.qty, 0),
    createExchangeRequest: async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      const it = o.items[0];
      const row: ExchangeWithDetails = {
        id: randomUUID(), orderId: o.id, orderItemId: it.id, userId: input.userId,
        requestedVariantId: input.requestedVariantId, qty: input.qty, reason: input.reason,
        status: 'requested', adminNote: null, restockReturned: true, resolvedById: null, resolvedAt: null,
        createdAt: new Date(), updatedAt: new Date(),
        order: { id: o.id, number: o.number, status: o.status },
        orderItem: { id: it.id, variantId: it.variantId, nameSnapshot: it.nameSnapshot, size: it.size, qty: it.qty },
        user: { id: users.custA.id, name: users.custA.name, phone: users.custA.phone },
        requestedVariant: { id: var30, productId, size: '30', color: 'White', product: { id: productId, name: 'White Shirt' } },
      };
      exchanges.push(row);
      return row;
    },
    listAdminExchanges: async (status: ExchangeStatus | undefined, skip, take) => {
      const filtered = exchanges.filter((e) => !status || e.status === status);
      return { items: filtered.slice(skip, skip + take), total: filtered.length };
    },
    findExchangeById: async (id) => exchanges.find((e) => e.id === id) ?? null,
    transitionExchangeAtomic: async (input) => {
      const row = exchanges.find((e) => e.id === input.exchangeId)!;
      row.status = input.nextStatus;
      return row;
    },
    reserveRefundAtomic: async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      o.payment!.refundedAmount += input.amountPaise;
      const r: Refund = {
        id: randomUUID(), orderId: o.id, paymentId: o.payment!.id, amount: input.amountPaise,
        reason: input.reason, status: 'pending', gatewayRefundId: null, errorMessage: null,
        actorId: input.actorId, processedAt: null, createdAt: new Date(), updatedAt: new Date(),
      };
      refunds.push(r);
      return { refund: r, payment: o.payment!, orderNumber: o.number };
    },
    finalizeRefundSuccess: async (input) => {
      const r = refunds.find((x) => x.id === input.refundId)!;
      const o = orders.find((x) => x.id === input.orderId)!;
      r.status = 'processed';
      r.gatewayRefundId = input.gatewayRefundId;
      r.processedAt = new Date();
      const status = o.payment!.refundedAmount >= o.payment!.amount ? 'refunded' : 'partially_refunded';
      o.payment!.status = status;
      o.paymentStatus = status;
      return { refund: r, paymentStatus: status };
    },
    rollbackFailedRefund: async () => undefined,
  };

  const gateway = {
    initiateRefund: vi.fn(async () => ({ refundId: 'rfnd_http_1', status: 'processed' })),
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
  const afterSaleController = new AfterSaleController(
    new AfterSaleService(store, gateway, { name: 'Vardhman School Uniforms', address: '', gstin: '' })
  );
  const app = createApp(config, {
    healthController: new HealthController(new HealthService({ ping: vi.fn().mockResolvedValue(true) })),
    authMiddleware,
    afterSaleController,
  });

  return {
    app,
    placedOrder,
    deliveredOrder,
    var30,
    tokA: signAccessToken(users.custA.id, 'customer', secret, 900),
    tokB: signAccessToken(users.custB.id, 'customer', secret, 900),
    tokStaff: signAccessToken(users.staff.id, 'staff', secret, 900),
    tokAdmin: signAccessToken(users.admin.id, 'admin', secret, 900),
  };
}

describe('Module 11 After-Sale HTTP integration', () => {
  it('enforces auth (401), strict RBAC (staff 403 on refund), IDOR (404), and validation (400)', async () => {
    const { app, placedOrder, deliveredOrder, tokA, tokB, tokStaff } = makeAfterSaleApp();
    const oid = placedOrder.id;

    // 401 unauth
    expect((await request(app).post(`/api/v1/orders/${oid}/cancel`).send({ reason: 'bad' })).status).toBe(401);
    expect((await request(app).post(`/api/v1/orders/${oid}/exchange`).send({})).status).toBe(401);
    expect((await request(app).get(`/api/v1/orders/${oid}/invoice`)).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/exchanges')).status).toBe(401);
    expect((await request(app).patch(`/api/v1/admin/exchanges/${randomUUID()}`).send({ status: 'approved' })).status).toBe(401);
    expect((await request(app).post(`/api/v1/admin/orders/${oid}/refund`).send({ reason: 'r' })).status).toBe(401);

    // Customer -> 403 on admin routes
    expect((await request(app).get('/api/v1/admin/exchanges').set('Authorization', `Bearer ${tokA}`)).status).toBe(403);
    expect((await request(app).patch(`/api/v1/admin/exchanges/${randomUUID()}`).set('Authorization', `Bearer ${tokA}`).send({ status: 'approved' })).status).toBe(403);
    expect((await request(app).post(`/api/v1/admin/orders/${oid}/refund`).set('Authorization', `Bearer ${tokA}`).send({ reason: 'r' })).status).toBe(403);

    // Staff -> 403 ONLY on refund (admin-only!)
    expect((await request(app).post(`/api/v1/admin/orders/${oid}/refund`).set('Authorization', `Bearer ${tokStaff}`).send({ reason: 'Need refund' })).status).toBe(403);

    // IDOR -> 404 for Customer B
    expect((await request(app).post(`/api/v1/orders/${oid}/cancel`).set('Authorization', `Bearer ${tokB}`).send({ reason: 'Steal cancel' })).status).toBe(404);
    expect((await request(app).post(`/api/v1/orders/${deliveredOrder.id}/exchange`).set('Authorization', `Bearer ${tokB}`).send({
      orderItemId: deliveredOrder.items[0].id, requestedVariantId: randomUUID(), qty: 1, reason: 'Steal exchange',
    })).status).toBe(404);
    expect((await request(app).get(`/api/v1/orders/${oid}/invoice`).set('Authorization', `Bearer ${tokB}`)).status).toBe(404);

    // Validation -> 400
    expect((await request(app).post(`/api/v1/orders/${oid}/cancel`).set('Authorization', `Bearer ${tokA}`).send({ reason: 'x' })).status).toBe(400);
    expect((await request(app).post(`/api/v1/orders/${deliveredOrder.id}/exchange`).set('Authorization', `Bearer ${tokA}`).send({ qty: 0 })).status).toBe(400);
  });

  it('completes cancel, exchange lifecycle, admin refund cap, and streams PDF invoice with security headers', async () => {
    const { app, placedOrder, deliveredOrder, var30, tokA, tokStaff, tokAdmin } = makeAfterSaleApp();

    // Cancel
    const cancelRes = await request(app)
      .post(`/api/v1/orders/${placedOrder.id}/cancel`)
      .set('Authorization', `Bearer ${tokA}`)
      .send({ reason: 'Ordered wrong size' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe('cancelled');
    expect(cancelRes.body.needsManualRefund).toBe(true);

    // Exchange request -> admin list (bare array + X-Total-Count) -> approve -> complete
    const exRes = await request(app)
      .post(`/api/v1/orders/${deliveredOrder.id}/exchange`)
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        orderItemId: deliveredOrder.items[0].id,
        requestedVariantId: var30,
        qty: 1,
        reason: 'Need size 30',
      });
    expect(exRes.status).toBe(201);

    const listRes = await request(app).get('/api/v1/admin/exchanges').set('Authorization', `Bearer ${tokStaff}`);
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body)).toBe(true);
    expect(listRes.headers['x-total-count']).toBe('1');

    expect((await request(app).patch(`/api/v1/admin/exchanges/${exRes.body.id}`).set('Authorization', `Bearer ${tokStaff}`).send({ status: 'approved' })).status).toBe(200);
    expect((await request(app).patch(`/api/v1/admin/exchanges/${exRes.body.id}`).set('Authorization', `Bearer ${tokStaff}`).send({ status: 'completed' })).status).toBe(200);

    // Admin refund partial + remaining + over-refund 400
    const r1 = await request(app)
      .post(`/api/v1/admin/orders/${placedOrder.id}/refund`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ amount: 400, reason: 'Partial refund' });
    expect(r1.status).toBe(200);
    expect(r1.body.paymentStatus).toBe('partially_refunded');

    const over = await request(app)
      .post(`/api/v1/admin/orders/${placedOrder.id}/refund`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ amount: 700, reason: 'Too much' });
    expect(over.status).toBe(400);

    const r2 = await request(app)
      .post(`/api/v1/admin/orders/${placedOrder.id}/refund`)
      .set('Authorization', `Bearer ${tokAdmin}`)
      .send({ reason: 'Remaining balance' });
    expect(r2.status).toBe(200);
    expect(r2.body.paymentStatus).toBe('refunded');

    // Invoice PDF (customer & staff)
    const pdfRes = await request(app)
      .get(`/api/v1/orders/${deliveredOrder.id}/invoice`)
      .set('Authorization', `Bearer ${tokA}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.headers['content-disposition']).toBe('attachment; filename="invoice-VU-2002.pdf"');
    expect(pdfRes.headers['cache-control']).toBe('private, no-store');
    expect(pdfRes.headers['x-content-type-options']).toBe('nosniff');
    expect((pdfRes.body as Buffer).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const staffPdfRes = await request(app)
      .get(`/api/v1/orders/${deliveredOrder.id}/invoice`)
      .set('Authorization', `Bearer ${tokStaff}`);
    expect(staffPdfRes.status).toBe(200);
  });
});
