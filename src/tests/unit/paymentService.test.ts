import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import type { OrderStatus, Payment, PaymentMethod, PaymentStatus } from '@prisma/client';
import type {
  CaptureOutcome,
  OrderWithPaymentAndItems,
  PaymentStore,
} from '../../repositories/PaymentRepository';
import {
  DEV_KEY_ID,
  DEV_KEY_SECRET,
  DEV_WEBHOOK_SECRET,
  DevPaymentProvider,
  RazorpayPaymentProvider,
  computeCheckoutSignature,
  computeWebhookSignature,
  type PaymentGatewayProvider,
} from '../../services/paymentGateway';
import { PaymentService } from '../../services/paymentService';

const silentLogger = pino({ level: 'silent' });

function makeOrderRecord(opts: {
  userId?: string;
  method?: PaymentMethod;
  provider?: 'razorpay' | 'cod';
  status?: OrderStatus;
  paymentStatus?: PaymentStatus;
  gatewayOrderId?: string | null;
  amountPaise?: number;
  createdAt?: Date;
  expiredAt?: Date | null;
}): OrderWithPaymentAndItems {
  const orderId = randomUUID();
  const userId = opts.userId ?? randomUUID();
  const amount = opts.amountPaise ?? 95_000;
  const createdAt = opts.createdAt ?? new Date();
  const method = opts.method ?? 'upi';
  const provider = opts.provider ?? (method === 'cod' ? 'cod' : 'razorpay');
  const paymentStatus = opts.paymentStatus ?? 'pending';

  const payment: Payment = {
    id: randomUUID(),
    orderId,
    provider,
    gatewayOrderId: provider === 'razorpay' ? (opts.gatewayOrderId ?? `order_test_${randomUUID().slice(0, 8)}`) : null,
    gatewayPaymentId: null,
    amount,
    currency: 'INR',
    status: paymentStatus,
    method,
    errorCode: null,
    errorDescription: null,
    refundedAmount: 0,
    needsManualRefund: false,
    capturedAt: null,
    failedAt: null,
    expiredAt: opts.expiredAt ?? null,
    createdAt,
    updatedAt: createdAt,
  };

  return {
    id: orderId,
    number: 'VU-1001',
    userId,
    status: opts.status ?? 'placed',
    subtotal: amount,
    discount: 0,
    deliveryFee: 0,
    total: amount,
    paymentMethod: method,
    paymentStatus,
    addressSnapshot: { name: 'Parent' },
    couponCode: null,
    courier: null,
    trackingNumber: null,
    eta: null,
    cancelReason: opts.status === 'cancelled' ? 'Payment timed out' : null,
    deliveryDateTime: null,
    adminContactPhone: null,
    acceptedAt: null,
    acceptedById: null,
    rejectedAt: null,
    rejectedById: null,
    idempotencyKey: `idem-${orderId.slice(0, 8)}`,
    createdAt,
    updatedAt: createdAt,
    payment,
    items: [
      {
        id: randomUUID(),
        orderId,
        variantId: randomUUID(),
        nameSnapshot: 'Shirt',
        imageSnapshot: null,
        size: '28',
        schoolSnapshot: 'DPS',
        price: amount,
        qty: 1,
      },
    ],
    events: [],
  };
}

function createHarness(
  gatewayOverride?: PaymentGatewayProvider,
  notifierOverride?: { notifyNewOrder: (orderId: string) => Promise<void> }
) {
  const orders: OrderWithPaymentAndItems[] = [];
  const webhookEvents = new Map<string, { id: string; status: string; errorMessage?: string }>();
  let lateOutOfStock = false;
  let refundCalls = 0;

  const store: PaymentStore = {
    setGatewayOrderId: vi.fn(async (orderId, gOrderId) => {
      const o = orders.find((x) => x.id === orderId)!;
      o.payment!.gatewayOrderId = gOrderId;
      return o.payment!;
    }),
    findOrderWithPaymentForUser: vi.fn(async (uid, oid) =>
      orders.find((x) => x.userId === uid && x.id === oid) ?? null
    ),
    findOrderByGatewayOrderId: vi.fn(async (goid) =>
      orders.find((x) => x.payment?.gatewayOrderId === goid) ?? null
    ),
    findOrderByGatewayPaymentId: vi.fn(async (gpid) =>
      orders.find((x) => x.payment?.gatewayPaymentId === gpid) ?? null
    ),
    claimWebhookEvent: vi.fn(async (input) => {
      const key = `${input.provider}:${input.eventId}`;
      if (webhookEvents.has(key)) return { claimed: false as const };
      const id = randomUUID();
      webhookEvents.set(key, { id, status: 'processed' });
      return { claimed: true as const, id };
    }),
    updateWebhookEventStatus: vi.fn(async (id, status, errorMessage) => {
      for (const v of webhookEvents.values()) {
        if (v.id === id) {
          v.status = status;
          v.errorMessage = errorMessage;
        }
      }
    }),
    capturePaymentAtomic: vi.fn(async (input): Promise<CaptureOutcome> => {
      const o = orders.find((x) => x.id === input.orderId);
      if (!o || !o.payment) return { kind: 'not_found' };
      if (o.payment.status === 'paid' || o.payment.status === 'refunded') {
        return { kind: 'already_paid', order: o };
      }
      if (input.amountPaise !== o.payment.amount) {
        return {
          kind: 'amount_mismatch',
          expectedPaise: o.payment.amount,
          receivedPaise: input.amountPaise,
          orderId: o.id,
        };
      }
      if (o.status === 'cancelled' && o.payment.expiredAt !== null) {
        if (lateOutOfStock) {
          o.payment.status = 'paid';
          o.payment.gatewayPaymentId = input.gatewayPaymentId;
          o.payment.needsManualRefund = true;
          o.paymentStatus = 'paid';
          o.events.push({
            id: randomUUID(), orderId: o.id, status: 'cancelled',
            note: 'Late payment captured after stock sold out', actorId: null, createdAt: new Date(),
          });
          return { kind: 'late_out_of_stock', order: o };
        }
        o.status = 'placed';
        o.cancelReason = null;
        o.paymentStatus = 'paid';
        o.payment.status = 'paid';
        o.payment.gatewayPaymentId = input.gatewayPaymentId;
        o.events.push({
          id: randomUUID(), orderId: o.id, status: 'placed',
          note: 'Late payment restored', actorId: null, createdAt: new Date(),
        });
        return { kind: 'late_restored', order: o };
      }

      o.payment.status = 'paid';
      o.payment.gatewayPaymentId = input.gatewayPaymentId;
      o.payment.capturedAt = new Date();
      o.paymentStatus = 'paid';
      o.events.push({
        id: randomUUID(), orderId: o.id, status: o.status,
        note: `Payment captured (${input.source})`, actorId: input.actorId, createdAt: new Date(),
      });
      return { kind: 'captured', order: o };
    }),
    markLatePaymentRefunded: vi.fn(async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      o.payment!.status = 'refunded';
      o.payment!.refundedAmount = input.refundedAmountPaise;
      o.payment!.needsManualRefund = false;
      o.paymentStatus = 'refunded';
    }),
    failPaymentAtomic: vi.fn(async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      if (o.payment!.status !== 'pending') return 'ignored';
      o.payment!.status = 'failed';
      o.payment!.errorCode = input.errorCode ?? null;
      o.payment!.errorDescription = input.errorDescription ?? null;
      o.payment!.failedAt = new Date();
      return 'failed';
    }),
    applyRefundProcessedAtomic: vi.fn(async (input) => {
      const o = orders.find((x) => x.payment?.gatewayPaymentId === input.gatewayPaymentId);
      if (!o || !o.payment) return 'ignored';
      const next = Math.min(o.payment.amount, o.payment.refundedAmount + input.refundAmountPaise);
      const status: PaymentStatus = next >= o.payment.amount ? 'refunded' : 'partially_refunded';
      o.payment.refundedAmount = next;
      o.payment.status = status;
      o.paymentStatus = status;
      return 'applied';
    }),
    findExpiredUnpaidOrderIds: vi.fn(async (cutoff) =>
      orders
        .filter(
          (o) =>
            o.payment?.provider === 'razorpay' &&
            (o.payment.status === 'pending' || o.payment.status === 'failed') &&
            o.payment.createdAt <= cutoff &&
            o.status === 'placed' &&
            o.paymentStatus === 'pending'
        )
        .map((o) => o.id)
    ),
    expireOrderPaymentAtomic: vi.fn(async (orderId) => {
      const o = orders.find((x) => x.id === orderId)!;
      o.status = 'cancelled';
      o.cancelReason = 'Payment timed out';
      o.payment!.status = 'failed';
      o.payment!.expiredAt = new Date();
      o.events.push({
        id: randomUUID(), orderId: o.id, status: 'cancelled',
        note: 'Auto-cancelled: payment timed out', actorId: null, createdAt: new Date(),
      });
      return true;
    }),
  };

  const gateway: PaymentGatewayProvider =
    gatewayOverride ??
    new DevPaymentProvider(silentLogger, false, {
      keyId: DEV_KEY_ID,
      keySecret: DEV_KEY_SECRET,
      webhookSecret: DEV_WEBHOOK_SECRET,
    });

  const service = new PaymentService(
    store,
    gateway,
    silentLogger,
    { timeoutMs: 15 * 60 * 1000 },
    notifierOverride
  );

  return {
    orders,
    webhookEvents,
    store,
    gateway,
    service,
    setLateOutOfStock: (v: boolean) => {
      lateOutOfStock = v;
    },
    getRefundCalls: () => refundCalls,
    incRefundCalls: () => {
      refundCalls++;
    },
  };
}

describe('PaymentGateway HMAC & production guard', () => {
  it('verifies checkout and raw-body webhook HMAC signatures strictly', () => {
    const provider = new RazorpayPaymentProvider('rzp_test_1', 'key_sec_1', 'wh_sec_1');
    const validCheckoutSig = computeCheckoutSignature('order_1', 'pay_1', 'key_sec_1');
    expect(provider.verifyCheckoutSignature({ gatewayOrderId: 'order_1', gatewayPaymentId: 'pay_1', signature: validCheckoutSig })).toBe(true);
    expect(provider.verifyCheckoutSignature({ gatewayOrderId: 'order_1', gatewayPaymentId: 'pay_2', signature: validCheckoutSig })).toBe(false);
    expect(provider.verifyCheckoutSignature({ gatewayOrderId: 'order_1', gatewayPaymentId: 'pay_1', signature: 'bad' })).toBe(false);

    const raw = Buffer.from('{"event":"payment.captured"}');
    const rawWithSpace = Buffer.from('{ "event":"payment.captured"}');
    const whSig = computeWebhookSignature(raw, 'wh_sec_1');
    expect(provider.verifyWebhookSignature(raw, whSig)).toBe(true);
    expect(provider.verifyWebhookSignature(rawWithSpace, whSig)).toBe(false);
    expect(provider.verifyWebhookSignature(raw, '0'.repeat(whSig.length))).toBe(false);
  });

  it('fails closed when DevPaymentProvider is constructed in production', () => {
    expect(() => new DevPaymentProvider(silentLogger, true)).toThrow();
  });
});

describe('PaymentService', () => {
  it('verifies valid signature, blocks tampered/IDOR/COD, and stays idempotent', async () => {
    const h = createHarness();
    const userA = randomUUID();
    const userB = randomUUID();
    const onlineOrder = makeOrderRecord({ userId: userA, method: 'upi', gatewayOrderId: 'order_dev_abc1' });
    const codOrder = makeOrderRecord({ userId: userA, method: 'cod' });
    h.orders.push(onlineOrder, codOrder);

    const goodSig = computeCheckoutSignature('order_dev_abc1', 'pay_dev_1', DEV_KEY_SECRET);

    // IDOR -> 404
    await expect(
      h.service.verifyPayment(userB, {
        orderId: onlineOrder.id,
        razorpayOrderId: 'order_dev_abc1',
        razorpayPaymentId: 'pay_dev_1',
        razorpaySignature: goodSig,
      })
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

    // COD -> 400
    await expect(
      h.service.verifyPayment(userA, {
        orderId: codOrder.id,
        razorpayOrderId: 'order_dev_abc1',
        razorpayPaymentId: 'pay_dev_1',
        razorpaySignature: goodSig,
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });

    // Mismatched gatewayOrderId -> 400 PAYMENT_VERIFICATION_FAILED
    await expect(
      h.service.verifyPayment(userA, {
        orderId: onlineOrder.id,
        razorpayOrderId: 'order_dev_wrong',
        razorpayPaymentId: 'pay_dev_1',
        razorpaySignature: goodSig,
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'PAYMENT_VERIFICATION_FAILED' });

    // Bad signature -> 400 PAYMENT_VERIFICATION_FAILED
    await expect(
      h.service.verifyPayment(userA, {
        orderId: onlineOrder.id,
        razorpayOrderId: 'order_dev_abc1',
        razorpayPaymentId: 'pay_dev_1',
        razorpaySignature: 'f'.repeat(64),
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'PAYMENT_VERIFICATION_FAILED' });
    expect(onlineOrder.paymentStatus).toBe('pending');

    // Valid signature -> paid
    const res1 = await h.service.verifyPayment(userA, {
      orderId: onlineOrder.id,
      razorpayOrderId: 'order_dev_abc1',
      razorpayPaymentId: 'pay_dev_1',
      razorpaySignature: goodSig,
    });
    expect(res1.paymentStatus).toBe('paid');
    expect(onlineOrder.events).toHaveLength(1);

    // Replay -> idempotent, no duplicate event
    const res2 = await h.service.verifyPayment(userA, {
      orderId: onlineOrder.id,
      razorpayOrderId: 'order_dev_abc1',
      razorpayPaymentId: 'pay_dev_1',
      razorpaySignature: goodSig,
    });
    expect(res2.paymentStatus).toBe('paid');
    expect(onlineOrder.events).toHaveLength(1);
  });

  it('handles webhook signature, dedupe, amount mismatch, out-of-order failed, and refund.processed', async () => {
    const h = createHarness();
    const order = makeOrderRecord({ method: 'upi', gatewayOrderId: 'order_wh_1', amountPaise: 95_000 });
    h.orders.push(order);

    // Invalid signature -> 400 without claiming event
    await expect(
      h.service.handleWebhook(Buffer.from('{}'), 'invalid_sig', 'evt_bad')
    ).rejects.toMatchObject({ statusCode: 400, code: 'PAYMENT_VERIFICATION_FAILED' });
    expect(h.webhookEvents.size).toBe(0);

    // Amount mismatch -> event marked failed, order stays pending
    const mismatchRaw = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_bad_amt', order_id: 'order_wh_1', amount: 100, currency: 'INR' } } },
      })
    );
    const mismatchRes = await h.service.handleWebhook(
      mismatchRaw,
      computeWebhookSignature(mismatchRaw, DEV_WEBHOOK_SECRET),
      'evt_mismatch'
    );
    expect(mismatchRes.action).toBe('amount_mismatch');
    expect(order.paymentStatus).toBe('pending');
    expect([...h.webhookEvents.values()][0].status).toBe('failed');

    // Valid capture
    const capRaw = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_ok_1', order_id: 'order_wh_1', amount: 95_000, currency: 'INR' } } },
      })
    );
    const capSig = computeWebhookSignature(capRaw, DEV_WEBHOOK_SECRET);
    const capRes = await h.service.handleWebhook(capRaw, capSig, 'evt_cap_1');
    expect(capRes.duplicate).toBe(false);
    expect(capRes.action).toBe('captured');
    expect(order.paymentStatus).toBe('paid');

    // Duplicate webhook -> no-op
    const dupRes = await h.service.handleWebhook(capRaw, capSig, 'evt_cap_1');
    expect(dupRes).toEqual({ received: true, duplicate: true });

    // Out-of-order payment.failed after paid -> ignored
    const failRaw = Buffer.from(
      JSON.stringify({
        event: 'payment.failed',
        payload: { payment: { entity: { id: 'pay_ok_1', order_id: 'order_wh_1', amount: 95_000, error_code: 'BAD_CARD' } } },
      })
    );
    const failRes = await h.service.handleWebhook(
      failRaw,
      computeWebhookSignature(failRaw, DEV_WEBHOOK_SECRET),
      'evt_fail_late'
    );
    expect(failRes.action).toBe('ignored');
    expect(order.paymentStatus).toBe('paid');

    // Partial then full refund.processed
    const partRefRaw = Buffer.from(
      JSON.stringify({
        event: 'refund.processed',
        payload: { refund: { entity: { id: 'rfnd_1', payment_id: 'pay_ok_1', amount: 40_000 } } },
      })
    );
    await h.service.handleWebhook(
      partRefRaw,
      computeWebhookSignature(partRefRaw, DEV_WEBHOOK_SECRET),
      'evt_ref_1'
    );
    expect(order.paymentStatus).toBe('partially_refunded');

    const fullRefRaw = Buffer.from(
      JSON.stringify({
        event: 'refund.processed',
        payload: { refund: { entity: { id: 'rfnd_2', payment_id: 'pay_ok_1', amount: 55_000 } } },
      })
    );
    await h.service.handleWebhook(
      fullRefRaw,
      computeWebhookSignature(fullRefRaw, DEV_WEBHOOK_SECRET),
      'evt_ref_2'
    );
    expect(order.paymentStatus).toBe('refunded');
  });

  it('expires only stale unpaid online orders and handles late payments (restore & refund)', async () => {
    const now = new Date('2026-12-24T12:00:00Z');
    const oldTime = new Date(now.getTime() - 20 * 60 * 1000);
    const recentTime = new Date(now.getTime() - 5 * 60 * 1000);

    const h = createHarness();
    const staleOnline = makeOrderRecord({ method: 'upi', gatewayOrderId: 'order_stale_1', createdAt: oldTime });
    const recentOnline = makeOrderRecord({ method: 'upi', gatewayOrderId: 'order_recent_1', createdAt: recentTime });
    const staleCod = makeOrderRecord({ method: 'cod', createdAt: oldTime });
    h.orders.push(staleOnline, recentOnline, staleCod);

    const expired = await h.service.expireStalePayments(now);
    expect(expired).toBe(1);
    expect(staleOnline.status).toBe('cancelled');
    expect(staleOnline.payment?.expiredAt).toBeTruthy();
    expect(recentOnline.status).toBe('placed');
    expect(staleCod.status).toBe('placed');

    // Late payment Case A: stock available -> restores order
    const lateRawA = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_late_a', order_id: 'order_stale_1', amount: 95_000, currency: 'INR' } } },
      })
    );
    const lateResA = await h.service.handleWebhook(
      lateRawA,
      computeWebhookSignature(lateRawA, DEV_WEBHOOK_SECRET),
      'evt_late_a'
    );
    expect(lateResA.action).toBe('late_restored');
    expect(staleOnline.status).toBe('placed');
    expect(staleOnline.paymentStatus).toBe('paid');
    expect(staleOnline.cancelReason).toBeNull();

    // Late payment Case B: stock sold out -> flags needsManualRefund when auto-refund unsupported
    const soldOutOrder = makeOrderRecord({
      method: 'upi',
      gatewayOrderId: 'order_sold_out',
      status: 'cancelled',
      expiredAt: oldTime,
    });
    h.orders.push(soldOutOrder);
    h.setLateOutOfStock(true);

    const lateRawB = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_late_b', order_id: 'order_sold_out', amount: 95_000, currency: 'INR' } } },
      })
    );
    const lateResB = await h.service.handleWebhook(
      lateRawB,
      computeWebhookSignature(lateRawB, DEV_WEBHOOK_SECRET),
      'evt_late_b'
    );
    expect(lateResB.action).toBe('late_out_of_stock');
    expect(soldOutOrder.status).toBe('cancelled');
    expect(soldOutOrder.payment?.needsManualRefund).toBe(true);

    // Late payment Case B with auto-refund enabled gateway
    const autoGateway: PaymentGatewayProvider = {
      name: 'razorpay',
      keyId: 'rzp_live',
      supportsAutoRefund: true,
      createOrder: vi.fn(),
      verifyCheckoutSignature: () => true,
      verifyWebhookSignature: (raw, sig) => sig === computeWebhookSignature(raw, DEV_WEBHOOK_SECRET),
      initiateRefund: vi.fn(async () => ({ refundId: 'rfnd_auto_1', status: 'processed' })),
    };
    const hAuto = createHarness(autoGateway);
    const soldOutAuto = makeOrderRecord({
      method: 'upi',
      gatewayOrderId: 'order_sold_auto',
      status: 'cancelled',
      expiredAt: oldTime,
    });
    hAuto.orders.push(soldOutAuto);
    hAuto.setLateOutOfStock(true);

    const lateRawC = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_late_c', order_id: 'order_sold_auto', amount: 95_000, currency: 'INR' } } },
      })
    );
    await hAuto.service.handleWebhook(
      lateRawC,
      computeWebhookSignature(lateRawC, DEV_WEBHOOK_SECRET),
      'evt_late_c'
    );
    expect(autoGateway.initiateRefund).toHaveBeenCalledOnce();
    expect(soldOutAuto.paymentStatus).toBe('refunded');
    expect(soldOutAuto.payment?.needsManualRefund).toBe(false);
  });

  it('prevents overlapping sweep executions with re-entrancy guard', async () => {
    const h = createHarness();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    vi.mocked(h.store.findExpiredUnpaidOrderIds).mockImplementationOnce(async () => {
      await gate;
      return [];
    });

    const p1 = h.service.expireStalePayments();
    const p2 = h.service.expireStalePayments();
    expect(await p2).toBe(0);
    release();
    await p1;
    expect(h.store.findExpiredUnpaidOrderIds).toHaveBeenCalledTimes(1);
  });

  it('notifies once on captured/late_restored, skips already_paid/late_out_of_stock, and never fails payment on notifier error', async () => {
    const notifier = { notifyNewOrder: vi.fn(async () => undefined) };
    const h = createHarness(undefined, notifier);

    // 1. First verifyPayment -> captured -> notifies once
    const onlineOrder = makeOrderRecord({ method: 'upi', gatewayOrderId: 'order_ntf_1' });
    h.orders.push(onlineOrder);
    const sig = computeCheckoutSignature('order_ntf_1', 'pay_ntf_1', DEV_KEY_SECRET);
    await h.service.verifyPayment(onlineOrder.userId, {
      orderId: onlineOrder.id,
      razorpayOrderId: 'order_ntf_1',
      razorpayPaymentId: 'pay_ntf_1',
      razorpaySignature: sig,
    });
    expect(notifier.notifyNewOrder).toHaveBeenCalledTimes(1);
    expect(notifier.notifyNewOrder).toHaveBeenCalledWith(onlineOrder.id);

    // 2. Subsequent webhook for already_paid -> does NOT notify again
    const rawDup = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_ntf_1', order_id: 'order_ntf_1', amount: 95_000, currency: 'INR' } } },
      })
    );
    await h.service.handleWebhook(rawDup, computeWebhookSignature(rawDup, DEV_WEBHOOK_SECRET), 'evt_ntf_dup');
    expect(notifier.notifyNewOrder).toHaveBeenCalledTimes(1);

    // 3. late_restored via webhook -> notifies once
    const lateRestored = makeOrderRecord({
      method: 'upi',
      gatewayOrderId: 'order_ntf_late_ok',
      status: 'cancelled',
      expiredAt: new Date(Date.now() - 30 * 60 * 1000),
    });
    h.orders.push(lateRestored);
    const rawLateOk = Buffer.from(
      JSON.stringify({
        event: 'order.paid',
        payload: {
          order: { entity: { id: 'order_ntf_late_ok', amount: 95_000, amount_paid: 95_000 } },
          payment: { entity: { id: 'pay_ntf_late_ok', order_id: 'order_ntf_late_ok', amount: 95_000, currency: 'INR' } },
        },
      })
    );
    await h.service.handleWebhook(rawLateOk, computeWebhookSignature(rawLateOk, DEV_WEBHOOK_SECRET), 'evt_ntf_late_ok');
    expect(notifier.notifyNewOrder).toHaveBeenCalledTimes(2);
    expect(notifier.notifyNewOrder).toHaveBeenLastCalledWith(lateRestored.id);

    // 4. late_out_of_stock -> does NOT notify as new fulfillable order
    const soldOut = makeOrderRecord({
      method: 'upi',
      gatewayOrderId: 'order_ntf_sold_out',
      status: 'cancelled',
      expiredAt: new Date(Date.now() - 30 * 60 * 1000),
    });
    h.orders.push(soldOut);
    h.setLateOutOfStock(true);
    const rawSold = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_ntf_sold', order_id: 'order_ntf_sold_out', amount: 95_000, currency: 'INR' } } },
      })
    );
    await h.service.handleWebhook(rawSold, computeWebhookSignature(rawSold, DEV_WEBHOOK_SECRET), 'evt_ntf_sold');
    expect(notifier.notifyNewOrder).toHaveBeenCalledTimes(2);

    // 5. Notifier error never breaks confirmed payment
    notifier.notifyNewOrder.mockRejectedValueOnce(new Error('Notification DB blip'));
    h.setLateOutOfStock(false);
    const resilientOrder = makeOrderRecord({ method: 'upi', gatewayOrderId: 'order_ntf_res' });
    h.orders.push(resilientOrder);
    const sigRes = computeCheckoutSignature('order_ntf_res', 'pay_ntf_res', DEV_KEY_SECRET);
    const res = await h.service.verifyPayment(resilientOrder.userId, {
      orderId: resilientOrder.id,
      razorpayOrderId: 'order_ntf_res',
      razorpayPaymentId: 'pay_ntf_res',
      razorpaySignature: sigRes,
    });
    expect(res.paymentStatus).toBe('paid');
  });
});
