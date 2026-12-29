import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import type { Address, Payment, Setting, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { OrderService } from '../../services/orderService';
import { OrderController } from '../../controllers/OrderController';
import { PaymentService } from '../../services/paymentService';
import { PaymentController } from '../../controllers/PaymentController';
import {
  DEV_KEY_ID,
  DEV_KEY_SECRET,
  DEV_WEBHOOK_SECRET,
  DevPaymentProvider,
  computeCheckoutSignature,
  computeWebhookSignature,
} from '../../services/paymentGateway';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type { OrderStore, OrderWithDetails, PricedVariantRecord } from '../../repositories/OrderRepository';
import type { OrderWithPaymentAndItems, PaymentStore } from '../../repositories/PaymentRepository';
import { AppError } from '../../utils/AppError';

const silentLogger = pino({ level: 'silent' });

function makePaymentsApp() {
  const secret = 'a'.repeat(40);
  const users: Record<'a' | 'b', User> = {
    a: {
      id: randomUUID(), name: 'Parent A', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543210', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    b: {
      id: randomUUID(), name: 'Parent B', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543211', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
  };

  const addressA: Address = {
    id: randomUUID(), userId: users.a.id, name: 'Parent A', phone: '+919876543210',
    line: '12 MG Road', city: 'Jaipur', state: 'RJ', pincode: '302001',
    isDefault: true, createdAt: new Date(), updatedAt: new Date(),
  };

  const variantId = randomUUID();
  const variants: PricedVariantRecord[] = [
    {
      id: variantId, productId: randomUUID(), size: '28', sizeSortOrder: 1, color: 'White',
      sku: 'SHIRT-28-W', price: 45_000, mrp: 50_000, stock: 10, reserved: 0, lowStockThreshold: 2,
      createdAt: new Date(), updatedAt: new Date(),
      product: {
        id: randomUUID(), name: 'White Shirt', slug: 'white-shirt', schoolId: null, categoryId: randomUUID(),
        gender: 'Unisex', fabric: null, fit: null, care: null, classMin: null, classMax: null,
        sizeChartJson: null, description: null, minPrice: 45_000, badge: null, featured: false,
        draft: false, deletedAt: null, createdAt: new Date(), updatedAt: new Date(), school: null, images: [],
      },
    },
  ];

  const settings: Setting = {
    id: 1, deliveryFee: 5_000, freeDeliveryAbove: 100_000, exchangeDays: 7, dailyRevenueTarget: 0, shopContactPhone: null, updatedAt: new Date(),
  };

  const orders: OrderWithPaymentAndItems[] = [];
  const webhookEvents = new Map<string, { id: string; status: string }>();
  let seq = 1001;

  const orderStore: OrderStore = {
    getPricedVariants: async (ids) => variants.filter((v) => ids.includes(v.id)),
    getSettings: async () => settings,
    findUserAddress: async (uid, aid) => (addressA.userId === uid && addressA.id === aid ? addressA : null),
    findByIdempotencyKey: async (uid, key) =>
      orders.find((o) => o.userId === uid && o.idempotencyKey === key) ?? null,
    createOrderAtomic: async (input) => {
      const now = new Date();
      const id = randomUUID();
      const payment: Payment = {
        id: randomUUID(),
        orderId: id,
        provider: input.paymentMethod === 'cod' ? 'cod' : 'razorpay',
        gatewayOrderId: null,
        gatewayPaymentId: null,
        amount: input.totalPaise,
        currency: 'INR',
        status: 'pending',
        method: input.paymentMethod,
        errorCode: null,
        errorDescription: null,
        refundedAmount: 0,
        needsManualRefund: false,
        capturedAt: null,
        failedAt: null,
        expiredAt: null,
        createdAt: now,
        updatedAt: now,
      };
      const order: OrderWithPaymentAndItems = {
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
        couponCode: null,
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
        events: [{ id: randomUUID(), orderId: id, status: 'placed', note: 'Order placed', actorId: input.userId, createdAt: now }],
        payment,
      };
      orders.push(order);
      return { order, created: true };
    },
    listCustomerOrders: async () => ({ items: [], total: 0 }),
    findCustomerOrderById: async () => null,
    listRecentOrders: async () => [],
    listAdminOrders: async () => ({ items: [], total: 0 }),
    findAdminOrderById: async () => null,
    transitionOrderStatus: async () => {
      throw new Error('unused');
    },
    acceptOrderAtomic: async () => {
      throw new Error('unused');
    },
    rejectOrderAtomic: async () => {
      throw new Error('unused');
    },
    markPaymentNeedsManualRefund: async () => undefined,
    findActorPhone: async () => null,
  };

  const paymentStore: PaymentStore = {
    setGatewayOrderId: async (orderId, gOrderId) => {
      const o = orders.find((x) => x.id === orderId)!;
      o.payment!.gatewayOrderId = gOrderId;
      return o.payment!;
    },
    findOrderWithPaymentForUser: async (uid, oid) =>
      orders.find((x) => x.userId === uid && x.id === oid) ?? null,
    findOrderByGatewayOrderId: async (goid) =>
      orders.find((x) => x.payment?.gatewayOrderId === goid) ?? null,
    findOrderByGatewayPaymentId: async () => null,
    claimWebhookEvent: async (input) => {
      const key = `${input.provider}:${input.eventId}`;
      if (webhookEvents.has(key)) return { claimed: false };
      const id = randomUUID();
      webhookEvents.set(key, { id, status: 'processed' });
      return { claimed: true, id };
    },
    updateWebhookEventStatus: async (id, status) => {
      for (const v of webhookEvents.values()) if (v.id === id) v.status = status;
    },
    capturePaymentAtomic: async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      if (o.payment!.status === 'paid') return { kind: 'already_paid', order: o };
      if (input.amountPaise !== o.payment!.amount) {
        return { kind: 'amount_mismatch', expectedPaise: o.payment!.amount, receivedPaise: input.amountPaise, orderId: o.id };
      }
      o.payment!.status = 'paid';
      o.payment!.gatewayPaymentId = input.gatewayPaymentId;
      o.paymentStatus = 'paid';
      return { kind: 'captured', order: o };
    },
    markLatePaymentRefunded: async () => undefined,
    failPaymentAtomic: async () => 'failed',
    applyRefundProcessedAtomic: async () => 'applied',
    findExpiredUnpaidOrderIds: async () => [],
    expireOrderPaymentAtomic: async () => false,
  };

  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/vardhman',
    CORS_ORIGINS: 'https://shop.vardhman.test',
    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    OTP_HASH_SECRET: 'c'.repeat(40),
  });

  const gateway = new DevPaymentProvider(silentLogger, false, {
    keyId: DEV_KEY_ID,
    keySecret: DEV_KEY_SECRET,
    webhookSecret: DEV_WEBHOOK_SECRET,
  });
  const paymentService = new PaymentService(paymentStore, gateway, silentLogger);
  const orderService = new OrderService(
    orderStore,
    { validateAndComputeCouponDiscount: async () => { throw new AppError(422, 'COUPON_INVALID', 'no'); } },
    { saveCart: vi.fn(async () => ({ items: [], subtotal: 0, itemCount: 0, hasStockIssues: false })) },
    paymentService
  );

  const authMiddleware = createAuthMiddleware(secret, {
    findActiveById: async (id) => Object.values(users).find((u) => u.id === id) ?? null,
  });
  const app = createApp(config, {
    healthController: new HealthController(new HealthService({ ping: vi.fn().mockResolvedValue(true) })),
    authMiddleware,
    orderController: new OrderController(orderService),
    paymentController: new PaymentController(paymentService),
  });

  return {
    app,
    addressA,
    variantId,
    webhookEvents,
    tokenA: signAccessToken(users.a.id, 'customer', secret, 900),
    tokenB: signAccessToken(users.b.id, 'customer', secret, 900),
  };
}

describe('Module 10 Payments HTTP integration', () => {
  it('enforces auth, validation, IDOR, signature verification, and online/COD order responses', async () => {
    const { app, tokenA, tokenB, addressA, variantId } = makePaymentsApp();
    const authA = `Bearer ${tokenA}`;
    const authB = `Bearer ${tokenB}`;

    // Unauth -> 401
    expect((await request(app).post('/api/v1/payments/verify').send({})).status).toBe(401);

    // Invalid body -> 400
    expect((await request(app).post('/api/v1/payments/verify').set('Authorization', authA).send({ orderId: 'bad' })).status).toBe(400);

    // Online order returns gateway payment summary
    const onlineRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', authA)
      .set('Idempotency-Key', 'pay-online-0001')
      .send({ items: [{ variantId, qty: 1 }], addressId: addressA.id, paymentMethod: 'upi' });
    expect(onlineRes.status).toBe(201);
    expect(onlineRes.body.payment.provider).toBe('razorpay');
    expect(onlineRes.body.payment.gatewayOrderId).toMatch(/^order_dev_/);
    expect(onlineRes.body.payment.amount).toBe(500);
    expect(onlineRes.body.payment.currency).toBe('INR');

    const { id: orderId } = onlineRes.body;
    const { gatewayOrderId } = onlineRes.body.payment;
    const goodSig = computeCheckoutSignature(gatewayOrderId, 'pay_test_123', DEV_KEY_SECRET);

    // Customer B IDOR -> 404
    expect(
      (await request(app).post('/api/v1/payments/verify').set('Authorization', authB).send({
        orderId, razorpayOrderId: gatewayOrderId, razorpayPaymentId: 'pay_test_123', razorpaySignature: goodSig,
      })).status
    ).toBe(404);

    // Bad sig -> 400 PAYMENT_VERIFICATION_FAILED
    const badRes = await request(app).post('/api/v1/payments/verify').set('Authorization', authA).send({
      orderId, razorpayOrderId: gatewayOrderId, razorpayPaymentId: 'pay_test_123', razorpaySignature: 'a'.repeat(64),
    });
    expect(badRes.status).toBe(400);
    expect(badRes.body.code).toBe('PAYMENT_VERIFICATION_FAILED');

    // Good sig -> 200 paid
    const okRes = await request(app).post('/api/v1/payments/verify').set('Authorization', authA).send({
      orderId, razorpayOrderId: gatewayOrderId, razorpayPaymentId: 'pay_test_123', razorpaySignature: goodSig,
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.paymentStatus).toBe('paid');

    // COD order returns payment: null
    const codRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', authA)
      .set('Idempotency-Key', 'pay-cod-0001')
      .send({ items: [{ variantId, qty: 1 }], addressId: addressA.id, paymentMethod: 'cod' });
    expect(codRes.status).toBe(201);
    expect(codRes.body.payment).toBeNull();
  });

  it('verifies webhook raw bytes (whitespace sensitive), bypasses JWT/CSRF, and deduplicates', async () => {
    const { app, tokenA, addressA, variantId, webhookEvents } = makePaymentsApp();
    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Idempotency-Key', 'pay-wh-0001')
      .send({ items: [{ variantId, qty: 1 }], addressId: addressA.id, paymentMethod: 'card' });
    const gatewayOrderId = orderRes.body.payment.gatewayOrderId;

    const rawBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_wh_1', order_id: gatewayOrderId, amount: 50_000, currency: 'INR' } } },
    });
    const validSig = computeWebhookSignature(Buffer.from(rawBody), DEV_WEBHOOK_SECRET);

    // Missing sig -> 400
    expect(
      (await request(app).post('/api/v1/payments/webhook').set('Content-Type', 'application/json').send(rawBody)).status
    ).toBe(400);

    // Altered whitespace with old sig -> 400 (proves express.raw() preserved raw bytes!)
    const spacedBody = rawBody.replace(':', ': ');
    expect(
      (await request(app)
        .post('/api/v1/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', validSig)
        .send(spacedBody)).status
    ).toBe(400);

    // Valid raw bytes without JWT/CSRF -> 200
    const firstWh = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', validSig)
      .set('X-Razorpay-Event-Id', 'evt_http_1')
      .send(rawBody);
    expect(firstWh.status).toBe(200);
    expect(firstWh.body).toEqual({ received: true, duplicate: false, action: 'captured' });

    // Duplicate eventId -> 200 duplicate: true, single DB record
    const dupWh = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', validSig)
      .set('X-Razorpay-Event-Id', 'evt_http_1')
      .send(rawBody);
    expect(dupWh.status).toBe(200);
    expect(dupWh.body).toEqual({ received: true, duplicate: true });
    expect(webhookEvents.size).toBe(1);

    // Malformed JSON with valid HMAC -> 400 VALIDATION_ERROR
    const badJson = '{not-json';
    const badJsonSig = computeWebhookSignature(Buffer.from(badJson), DEV_WEBHOOK_SECRET);
    const badJsonRes = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', badJsonSig)
      .send(badJson);
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body.code).toBe('VALIDATION_ERROR');
  });
});
