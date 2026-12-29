import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ExchangeStatus, OrderStatus, Payment, PaymentMethod, PaymentStatus, Refund, Setting } from '@prisma/client';
import type {
  AfterSaleStore,
  ExchangeWithDetails,
  OrderForAfterSale,
  VariantLookup,
} from '../../repositories/AfterSaleRepository';
import { AfterSaleService } from '../../services/afterSaleService';

function createHarness() {
  const userA = randomUUID();
  const userB = randomUUID();
  const adminId = randomUUID();
  const productA = randomUUID();
  const productB = randomUUID();
  const varA28 = randomUUID();
  const varA30 = randomUUID();
  const varB28 = randomUUID();

  const variants: VariantLookup[] = [
    {
      id: varA28, productId: productA, size: '28', sizeSortOrder: 1, color: 'White', sku: 'S-28',
      price: 50_000, mrp: 60_000, stock: 5, reserved: 0, lowStockThreshold: 2,
      createdAt: new Date(), updatedAt: new Date(),
      product: { id: productA, name: 'White Shirt', draft: false, deletedAt: null },
    },
    {
      id: varA30, productId: productA, size: '30', sizeSortOrder: 2, color: 'White', sku: 'S-30',
      price: 50_000, mrp: 60_000, stock: 5, reserved: 0, lowStockThreshold: 2,
      createdAt: new Date(), updatedAt: new Date(),
      product: { id: productA, name: 'White Shirt', draft: false, deletedAt: null },
    },
    {
      id: varB28, productId: productB, size: '28', sizeSortOrder: 1, color: 'Navy', sku: 'B-28',
      price: 150_000, mrp: 180_000, stock: 5, reserved: 0, lowStockThreshold: 2,
      createdAt: new Date(), updatedAt: new Date(),
      product: { id: productB, name: 'Expensive Blazer', draft: false, deletedAt: null },
    },
  ];

  const settings: Setting = {
    id: 1, deliveryFee: 5_000, freeDeliveryAbove: 100_000, exchangeDays: 7, dailyRevenueTarget: 0, shopContactPhone: null, updatedAt: new Date(),
  };

  function makeOrder(opts: {
    userId?: string;
    status?: OrderStatus;
    paymentMethod?: PaymentMethod;
    paymentStatus?: PaymentStatus;
    amount?: number;
    deliveredAt?: Date;
    qty?: number;
  }): OrderForAfterSale {
    const orderId = randomUUID();
    const orderItemId = randomUUID();
    const amount = opts.amount ?? 100_000;
    const method = opts.paymentMethod ?? 'upi';
    const paymentStatus = opts.paymentStatus ?? 'paid';
    const payment: Payment = {
      id: randomUUID(),
      orderId,
      provider: method === 'cod' ? 'cod' : 'razorpay',
      gatewayOrderId: method === 'cod' ? null : 'order_rzp_1',
      gatewayPaymentId: method === 'cod' ? null : (paymentStatus === 'paid' || paymentStatus === 'partially_refunded' ? 'pay_rzp_1' : null),
      amount,
      currency: 'INR',
      status: paymentStatus,
      method,
      errorCode: null,
      errorDescription: null,
      refundedAmount: 0,
      needsManualRefund: false,
      capturedAt: paymentStatus === 'paid' ? new Date() : null,
      failedAt: null,
      expiredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const events = opts.deliveredAt
      ? [{ id: randomUUID(), orderId, status: 'delivered' as OrderStatus, note: null, actorId: adminId, createdAt: opts.deliveredAt }]
      : [];
    return {
      id: orderId,
      number: 'VU-1010',
      userId: opts.userId ?? userA,
      status: opts.status ?? 'placed',
      subtotal: amount,
      discount: 0,
      deliveryFee: 0,
      total: amount,
      paymentMethod: method,
      paymentStatus,
      addressSnapshot: { name: 'Parent A', city: 'Jaipur' },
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
      idempotencyKey: `idem-${orderId.slice(0, 8)}`,
      createdAt: new Date(),
      updatedAt: new Date(),
      payment,
      events,
      items: [
        {
          id: orderItemId,
          orderId,
          variantId: varA28,
          nameSnapshot: 'White Shirt',
          imageSnapshot: null,
          size: '28',
          schoolSnapshot: 'DPS',
          price: 50_000,
          qty: opts.qty ?? 2,
          variant: { id: varA28, productId: productA, size: '28' },
        },
      ],
    };
  }

  const orders: OrderForAfterSale[] = [];
  const exchanges: ExchangeWithDetails[] = [];
  const refunds: Refund[] = [];
  const transitionCalls: Array<{ nextStatus: ExchangeStatus; restockReturned?: boolean }> = [];

  const store: AfterSaleStore = {
    getSettings: vi.fn(async () => settings),
    findOrderForCustomer: vi.fn(async (uid, oid) =>
      orders.find((o) => o.userId === uid && o.id === oid) ?? null
    ),
    findOrderById: vi.fn(async (oid) => orders.find((o) => o.id === oid) ?? null),
    cancelOrderAtomic: vi.fn(async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      o.status = 'cancelled';
      o.cancelReason = input.reason;
      const needsManualRefund =
        o.payment?.provider === 'razorpay' &&
        (o.payment.status === 'paid' || o.payment.status === 'partially_refunded');
      if (needsManualRefund && o.payment) o.payment.needsManualRefund = true;
      return { order: o, needsManualRefund };
    }),
    findVariantForExchange: vi.fn(async (vid) => variants.find((v) => v.id === vid) ?? null),
    sumActiveExchangeQty: vi.fn(async (oiid) =>
      exchanges
        .filter((e) => e.orderItemId === oiid && ['requested', 'approved', 'completed'].includes(e.status))
        .reduce((s, e) => s + e.qty, 0)
    ),
    createExchangeRequest: vi.fn(async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      const it = o.items.find((x) => x.id === input.orderItemId)!;
      const rv = variants.find((x) => x.id === input.requestedVariantId)!;
      const row: ExchangeWithDetails = {
        id: randomUUID(),
        orderId: input.orderId,
        orderItemId: input.orderItemId,
        userId: input.userId,
        requestedVariantId: input.requestedVariantId,
        qty: input.qty,
        reason: input.reason,
        status: 'requested',
        adminNote: null,
        restockReturned: true,
        resolvedById: null,
        resolvedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        order: { id: o.id, number: o.number, status: o.status },
        orderItem: { id: it.id, variantId: it.variantId, nameSnapshot: it.nameSnapshot, size: it.size, qty: it.qty },
        user: { id: userA, name: 'Parent A', phone: '+919876543210' },
        requestedVariant: { id: rv.id, productId: rv.productId, size: rv.size, color: rv.color, product: { id: rv.product.id, name: rv.product.name } },
      };
      exchanges.push(row);
      return row;
    }),
    listAdminExchanges: vi.fn(async (status, skip, take) => {
      const filtered = exchanges.filter((e) => !status || e.status === status);
      return { items: filtered.slice(skip, skip + take), total: filtered.length };
    }),
    findExchangeById: vi.fn(async (id) => exchanges.find((e) => e.id === id) ?? null),
    transitionExchangeAtomic: vi.fn(async (input) => {
      transitionCalls.push({ nextStatus: input.nextStatus, restockReturned: input.restockReturned });
      const row = exchanges.find((e) => e.id === input.exchangeId)!;
      row.status = input.nextStatus;
      if (input.adminNote !== undefined) row.adminNote = input.adminNote;
      if (input.restockReturned !== undefined) row.restockReturned = input.restockReturned;
      row.resolvedById = input.actorId;
      if (input.nextStatus === 'completed' || input.nextStatus === 'rejected') row.resolvedAt = new Date();
      return row;
    }),
    reserveRefundAtomic: vi.fn(async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      o.payment!.refundedAmount += input.amountPaise;
      const refund: Refund = {
        id: randomUUID(), orderId: o.id, paymentId: o.payment!.id, amount: input.amountPaise,
        reason: input.reason, status: 'pending', gatewayRefundId: null, errorMessage: null,
        actorId: input.actorId, processedAt: null, createdAt: new Date(), updatedAt: new Date(),
      };
      refunds.push(refund);
      return { refund, payment: o.payment!, orderNumber: o.number };
    }),
    finalizeRefundSuccess: vi.fn(async (input) => {
      const refund = refunds.find((r) => r.id === input.refundId)!;
      const o = orders.find((x) => x.id === input.orderId)!;
      refund.status = 'processed';
      refund.gatewayRefundId = input.gatewayRefundId;
      refund.processedAt = new Date();
      const nextStatus: PaymentStatus = o.payment!.refundedAmount >= o.payment!.amount ? 'refunded' : 'partially_refunded';
      o.payment!.status = nextStatus;
      o.paymentStatus = nextStatus;
      return { refund, paymentStatus: nextStatus };
    }),
    rollbackFailedRefund: vi.fn(async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      o.payment!.refundedAmount -= input.amountPaise;
      const refund = refunds.find((r) => r.id === input.refundId)!;
      refund.status = 'failed';
      refund.errorMessage = input.errorMessage;
    }),
  };

  const gateway = {
    initiateRefund: vi.fn(async () => ({ refundId: `rfnd_${randomUUID().slice(0, 6)}`, status: 'processed' })),
  };

  const service = new AfterSaleService(store, gateway, {
    name: 'Vardhman School Uniforms',
    address: '',
    gstin: '',
  });

  return { userA, userB, adminId, varA28, varA30, varB28, orders, exchanges, refunds, transitionCalls, store, gateway, service, makeOrder };
}

describe('AfterSaleService', () => {
  it('cancels placed/packed orders, flags paid online orders for manual refund, blocks shipped & IDOR', async () => {
    const h = createHarness();
    const paidOrder = h.makeOrder({ status: 'placed', paymentMethod: 'upi', paymentStatus: 'paid' });
    const shippedOrder = h.makeOrder({ status: 'shipped', paymentMethod: 'cod', paymentStatus: 'pending' });
    h.orders.push(paidOrder, shippedOrder);

    await expect(
      h.service.cancelOrder(h.userB, paidOrder.id, { reason: 'Wrong item' })
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

    await expect(
      h.service.cancelOrder(h.userA, shippedOrder.id, { reason: 'Too late' })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_STATUS_TRANSITION' });

    const res = await h.service.cancelOrder(h.userA, paidOrder.id, { reason: 'Ordered wrong size' });
    expect(res.status).toBe('cancelled');
    expect(res.needsManualRefund).toBe(true);
    expect(paidOrder.paymentStatus).toBe('paid');
  });

  it('enforces exchange window, delivered-only, same-product, qty limit, and admin transitions', async () => {
    const h = createHarness();
    const now = new Date('2026-12-24T00:00:00Z');
    const freshDelivered = h.makeOrder({ status: 'delivered', deliveredAt: new Date('2026-12-22T00:00:00Z'), qty: 2 });
    const oldDelivered = h.makeOrder({ status: 'delivered', deliveredAt: new Date('2026-12-01T00:00:00Z'), qty: 1 });
    const placedOrder = h.makeOrder({ status: 'placed' });
    h.orders.push(freshDelivered, oldDelivered, placedOrder);

    // Non-delivered -> 409
    await expect(
      h.service.requestExchange(h.userA, placedOrder.id, {
        orderItemId: placedOrder.items[0].id, requestedVariantId: h.varA30, qty: 1, reason: 'Too small',
      }, now)
    ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_STATUS_TRANSITION' });

    // Expired window -> 409
    await expect(
      h.service.requestExchange(h.userA, oldDelivered.id, {
        orderItemId: oldDelivered.items[0].id, requestedVariantId: h.varA30, qty: 1, reason: 'Too small',
      }, now)
    ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_STATUS_TRANSITION' });

    // Cross-order item ID -> 404
    await expect(
      h.service.requestExchange(h.userA, freshDelivered.id, {
        orderItemId: oldDelivered.items[0].id, requestedVariantId: h.varA30, qty: 1, reason: 'Wrong',
      }, now)
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

    // Different product (free upgrade attack) -> 400
    await expect(
      h.service.requestExchange(h.userA, freshDelivered.id, {
        orderItemId: freshDelivered.items[0].id, requestedVariantId: h.varB28, qty: 1, reason: 'Want blazer',
      }, now)
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });

    // Same variant swap -> 400
    await expect(
      h.service.requestExchange(h.userA, freshDelivered.id, {
        orderItemId: freshDelivered.items[0].id, requestedVariantId: h.varA28, qty: 1, reason: 'Same size',
      }, now)
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });

    // Valid exchange for qty 2
    const ex = await h.service.requestExchange(h.userA, freshDelivered.id, {
      orderItemId: freshDelivered.items[0].id, requestedVariantId: h.varA30, qty: 2, reason: 'Need size 30',
    }, now);
    expect(ex.status).toBe('requested');

    // Exceeding remaining qty -> 400
    await expect(
      h.service.requestExchange(h.userA, freshDelivered.id, {
        orderItemId: freshDelivered.items[0].id, requestedVariantId: h.varA30, qty: 1, reason: 'Duplicate',
      }, now)
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });

    // Invalid jump requested -> completed -> 409
    await expect(
      h.service.updateExchangeStatus(ex.id, h.adminId, { status: 'completed' })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_STATUS_TRANSITION' });

    // Valid flow requested -> approved -> completed
    await h.service.updateExchangeStatus(ex.id, h.adminId, { status: 'approved' });
    const done = await h.service.updateExchangeStatus(ex.id, h.adminId, { status: 'completed', restockReturned: false });
    expect(done.status).toBe('completed');
    expect(h.transitionCalls.at(-1)).toEqual({ nextStatus: 'completed', restockReturned: false });
  });

  it('caps refunds at paid amount, rejects COD/unpaid, and rolls back on gateway failure', async () => {
    const h = createHarness();
    const paidOrder = h.makeOrder({ amount: 100_000, paymentMethod: 'upi', paymentStatus: 'paid' });
    const codOrder = h.makeOrder({ amount: 50_000, paymentMethod: 'cod', paymentStatus: 'pending' });
    h.orders.push(paidOrder, codOrder);

    // COD -> 400
    await expect(
      h.service.issueRefund(codOrder.id, h.adminId, { reason: 'COD return' })
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });

    // Over-refund -> 400 without calling gateway
    await expect(
      h.service.issueRefund(paidOrder.id, h.adminId, { amount: 1500, reason: 'Too much' })
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
    expect(h.gateway.initiateRefund).not.toHaveBeenCalled();

    // Partial refund ₹400
    const r1 = await h.service.issueRefund(paidOrder.id, h.adminId, { amount: 400, reason: 'Partial' });
    expect(r1.paymentStatus).toBe('partially_refunded');
    expect(r1.amount).toBe(400);

    // Gateway failure rolls back remaining ₹600
    h.gateway.initiateRefund.mockRejectedValueOnce(new Error('Razorpay down'));
    await expect(
      h.service.issueRefund(paidOrder.id, h.adminId, { amount: 600, reason: 'Rest' })
    ).rejects.toMatchObject({ statusCode: 502 });
    expect(paidOrder.payment?.refundedAmount).toBe(40_000);
    expect(h.refunds.at(-1)?.status).toBe('failed');

    // Retry default full remaining ₹600 -> refunded
    const r2 = await h.service.issueRefund(paidOrder.id, h.adminId, { reason: 'Final retry' });
    expect(r2.paymentStatus).toBe('refunded');
    expect(r2.amount).toBe(600);
  });
});
