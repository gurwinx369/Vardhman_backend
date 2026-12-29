import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Address, OrderStatus, Setting } from '@prisma/client';
import type {
  CreateOrderTransactionInput,
  OrderStore,
  OrderWithDetails,
  PricedVariantRecord,
  RecentOrderRecord,
  UpdateOrderStatusTransactionInput,
} from '../../repositories/OrderRepository';
import {
  OrderService,
  dbStatusToAdminApi,
  dbStatusToCustomerApi,
} from '../../services/orderService';
import { createOrderSchema } from '../../validators/order.schema';
import { AppError } from '../../utils/AppError';

function createHarness() {
  const userA = randomUUID();
  const userB = randomUUID();
  const adminId = randomUUID();
  const addressA: Address = {
    id: randomUUID(),
    userId: userA,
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

  const variantId1 = randomUUID();
  const variantId2 = randomUUID();
  const variants: PricedVariantRecord[] = [
    {
      id: variantId1,
      productId: randomUUID(),
      size: '28',
      sizeSortOrder: 1,
      color: 'White',
      sku: 'SHIRT-28-W',
      price: 45000, // ₹450
      mrp: 50000,
      stock: 10,
      reserved: 2,
      lowStockThreshold: 3,
      createdAt: new Date(),
      updatedAt: new Date(),
      product: {
        id: randomUUID(),
        name: 'White Shirt',
        slug: 'white-shirt',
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
        images: [{ id: randomUUID(), productId: randomUUID(), url: 'https://cdn.test/shirt.webp', sortOrder: 0 }],
      },
    },
    {
      id: variantId2,
      productId: randomUUID(),
      size: '30',
      sizeSortOrder: 2,
      color: 'Grey',
      sku: 'TROUSER-30-G',
      price: 70000, // ₹700
      mrp: 80000,
      stock: 5,
      reserved: 0,
      lowStockThreshold: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
      product: {
        id: randomUUID(),
        name: 'Grey Trouser',
        slug: 'grey-trouser',
        schoolId: null,
        categoryId: randomUUID(),
        gender: 'Boys',
        fabric: null,
        fit: null,
        care: null,
        classMin: null,
        classMax: null,
        sizeChartJson: null,
        description: null,
        minPrice: 70000,
        badge: null,
        featured: false,
        draft: false,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        school: null,
        images: [],
      },
    },
  ];

  let settings: Setting = {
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
  const transitionCalls: UpdateOrderStatusTransactionInput[] = [];
  const releasedItems: Array<{ variantId: string; qty: number }> = [];
  const manualRefundOrderIds: string[] = [];

  const store: OrderStore = {
    getPricedVariants: vi.fn(async (ids: string[]) => variants.filter((v) => ids.includes(v.id))),
    getSettings: vi.fn(async () => settings),
    findUserAddress: vi.fn(async (uid: string, aid: string) =>
      addressA.userId === uid && addressA.id === aid ? addressA : null
    ),
    findActorPhone: vi.fn(async () => '+919876500099'),
    findByIdempotencyKey: vi.fn(async (uid: string, key: string) =>
      orders.find((o) => o.userId === uid && o.idempotencyKey === key) ?? null
    ),
    createOrderAtomic: vi.fn(async (input: CreateOrderTransactionInput) => {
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
        items: input.orderItems.map((it) => ({
          id: randomUUID(),
          orderId: id,
          ...it,
        })),
        events: [
          {
            id: randomUUID(),
            orderId: id,
            status: 'placed',
            note: 'Order placed',
            actorId: input.userId,
            createdAt: now,
          },
        ],
      };
      orders.push(order);
      return { order, created: true };
    }),
    listCustomerOrders: vi.fn(async (uid: string, status: OrderStatus | undefined, skip: number, take: number) => {
      const filtered = orders.filter((o) => o.userId === uid && (!status || o.status === status));
      return { items: filtered.slice(skip, skip + take), total: filtered.length };
    }),
    findCustomerOrderById: vi.fn(async (uid: string, oid: string) =>
      orders.find((o) => o.userId === uid && o.id === oid) ?? null
    ),
    listRecentOrders: vi.fn(async (limit: number): Promise<RecentOrderRecord[]> =>
      orders.slice(0, limit).map((o) => ({
        ...o,
        items: o.items.map((it) => ({
          ...it,
          variant: {
            product: {
              school:
                it.variantId === variantId1
                  ? { name: 'Delhi Public School', shortName: 'DPS' }
                  : null,
            },
          },
        })),
      }))
    ),
    listAdminOrders: vi.fn(async (filter) => {
      const filtered = orders.filter((o) => !filter.status || o.status === filter.status);
      return { items: filtered.slice(filter.skip, filter.skip + filter.take), total: filtered.length };
    }),
    findAdminOrderById: vi.fn(async (oid: string) => orders.find((o) => o.id === oid) ?? null),
    transitionOrderStatus: vi.fn(async (input: UpdateOrderStatusTransactionInput) => {
      transitionCalls.push(input);
      const o = orders.find((x) => x.id === input.orderId)!;
      o.status = input.nextStatus;
      if (input.courier !== undefined) o.courier = input.courier;
      if (input.trackingNumber !== undefined) o.trackingNumber = input.trackingNumber;
      if (input.eta !== undefined) o.eta = input.eta;
      if (input.cancelReason !== undefined) o.cancelReason = input.cancelReason;
      if (input.markCodPaid) o.paymentStatus = 'paid';
      o.events.push({
        id: randomUUID(),
        orderId: o.id,
        status: input.nextStatus,
        note: input.note ?? input.cancelReason ?? null,
        actorId: input.actorId,
        createdAt: new Date(),
      });
      return o;
    }),
    acceptOrderAtomic: vi.fn(async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      if (o.status !== 'placed') {
        throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Already decided');
      }
      o.status = 'accepted';
      o.deliveryDateTime = input.deliveryDateTime;
      o.adminContactPhone = input.adminContactPhone;
      o.acceptedAt = new Date();
      o.acceptedById = input.actorId;
      o.events.push({
        id: randomUUID(),
        orderId: o.id,
        status: 'accepted',
        note: input.note ?? 'Order accepted',
        actorId: input.actorId,
        createdAt: new Date(),
      });
      return o;
    }),
    rejectOrderAtomic: vi.fn(async (input) => {
      const o = orders.find((x) => x.id === input.orderId)!;
      if (o.status !== 'placed') {
        throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Already decided');
      }
      o.status = 'rejected';
      o.cancelReason = input.reason;
      o.rejectedAt = new Date();
      o.rejectedById = input.actorId;
      releasedItems.push(...input.items);
      o.events.push({
        id: randomUUID(),
        orderId: o.id,
        status: 'rejected',
        note: input.reason,
        actorId: input.actorId,
        createdAt: new Date(),
      });
      return o;
    }),
    markPaymentNeedsManualRefund: vi.fn(async (oid: string) => {
      manualRefundOrderIds.push(oid);
      const o = orders.find((x) => x.id === oid);
      if (o?.payment) o.payment.needsManualRefund = true;
    }),
  };

  const couponValidator = {
    validateAndComputeCouponDiscount: vi.fn(async (code: string, _uid: string, subtotalPaise: number) => {
      const upper = code.trim().toUpperCase();
      if (upper === 'PCT20') {
        // 20% capped at ₹150 (15000 paise)
        return { couponId: randomUUID(), code: 'PCT20', discountPaise: Math.min(Math.round(subtotalPaise * 0.2), 15000) };
      }
      if (upper === 'FLAT5000') {
        // Fixed capped at subtotal
        return { couponId: randomUUID(), code: 'FLAT5000', discountPaise: Math.min(500000, subtotalPaise) };
      }
      throw new AppError(422, 'COUPON_INVALID', 'Coupon is invalid or expired');
    }),
  };

  const cartService = {
    saveCart: vi.fn(async () => ({ items: [], subtotal: 0, itemCount: 0, hasStockIssues: false })),
  };

  const service = new OrderService(store, couponValidator, cartService);
  return {
    userA,
    userB,
    adminId,
    addressA,
    variantId1,
    variantId2,
    orders,
    transitionCalls,
    releasedItems,
    manualRefundOrderIds,
    store,
    couponValidator,
    cartService,
    service,
    setSettings: (next: Partial<Setting>) => {
      settings = { ...settings, ...next };
    },
  };
}

describe('OrderService', () => {
  it('calculates pricing math, free-delivery threshold, duplicate variant merging, and coupon caps', async () => {
    const h = createHarness();

    // Merge duplicate lines of variantId1 (1 + 1 = 2 * ₹450 = ₹900 < ₹1000 => ₹50 delivery)
    const below = await h.service.quote(h.userA, {
      items: [
        { variantId: h.variantId1, qty: 1 },
        { variantId: h.variantId1, qty: 1 },
      ],
    });
    expect(below.items).toHaveLength(1);
    expect(below.items[0].qty).toBe(2);
    expect(below.subtotal).toBe(900);
    expect(below.deliveryFee).toBe(50);
    expect(below.total).toBe(950);
    expect(below.hasStockIssues).toBe(false);

    // Above threshold: ₹900 + ₹700 = ₹1600 >= ₹1000 => free delivery
    const above = await h.service.quote(h.userA, {
      items: [
        { variantId: h.variantId1, qty: 2 },
        { variantId: h.variantId2, qty: 1 },
      ],
      couponCode: 'PCT20',
    });
    // 20% of 1600 = 320, capped at 150
    expect(above.subtotal).toBe(1600);
    expect(above.discount).toBe(150);
    expect(above.deliveryFee).toBe(0);
    expect(above.total).toBe(1450);

    // Fixed coupon capped by subtotal
    const capped = await h.service.quote(h.userA, {
      items: [{ variantId: h.variantId1, qty: 1 }],
      couponCode: 'FLAT5000',
    });
    expect(capped.discount).toBe(450);
    expect(capped.deliveryFee).toBe(50);
    expect(capped.total).toBe(50);

    // Invalid coupon -> 422 COUPON_INVALID
    await expect(
      h.service.quote(h.userA, {
        items: [{ variantId: h.variantId1, qty: 1 }],
        couponCode: 'EXPIRED',
      })
    ).rejects.toMatchObject({ statusCode: 422, code: 'COUPON_INVALID' });
  });

  it('strips malicious client-sent price/total/status fields and charges DB price', async () => {
    const h = createHarness();
    const parsed = createOrderSchema.parse({
      items: [{ variantId: h.variantId1, qty: 2, price: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'upi',
      price: 1,
      subtotal: 1,
      discount: 9999,
      total: 1,
      status: 'delivered',
      paymentStatus: 'paid',
    });

    expect((parsed as Record<string, unknown>).total).toBeUndefined();
    expect((parsed as Record<string, unknown>).status).toBeUndefined();
    expect((parsed as Record<string, unknown>).paymentStatus).toBeUndefined();

    const { order, created } = await h.service.createOrder(h.userA, 'idem-key-0001', parsed);
    expect(created).toBe(true);
    expect(order.subtotal).toBe(900);
    expect(order.discount).toBe(0);
    expect(order.deliveryFee).toBe(50);
    expect(order.total).toBe(950);
    expect(order.status).toBe('placed');
    expect(order.paymentStatus).toBe('pending');
  });

  it('enforces forward-only state machine, rejects disallowed jumps, and sets COD paid on delivered', async () => {
    const h = createHarness();
    const { order: codOrder } = await h.service.createOrder(h.userA, 'idem-cod-0001', {
      items: [{ variantId: h.variantId1, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'cod',
    });

    // Disallowed jumps from placed (must go through accepted first)
    await expect(
      h.service.updateAdminOrderStatus(codOrder.id, h.adminId, { status: 'delivered' })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_STATUS_TRANSITION' });
    await expect(
      h.service.updateAdminOrderStatus(codOrder.id, h.adminId, { status: 'packed' })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_STATUS_TRANSITION' });

    // Valid forward path: placed -> accepted -> packed -> shipped -> out-for-delivery -> delivered
    const accepted = await h.service.acceptOrder(codOrder.id, h.adminId, {
      deliveryDateTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    expect(accepted.status).toBe('accepted');
    expect(accepted.adminContactPhone).toBe('+919876500001');

    const packed = await h.service.updateAdminOrderStatus(codOrder.id, h.adminId, { status: 'packed' });
    expect(packed.status).toBe('packed');

    const shipped = await h.service.updateAdminOrderStatus(codOrder.id, h.adminId, {
      status: 'shipped',
      courier: 'BlueDart',
      trackingNumber: 'BD123',
    });
    expect(shipped.status).toBe('shipped');
    expect(h.transitionCalls.at(-1)?.nextStatus).toBe('shipped');
    expect(h.transitionCalls.at(-1)?.items).toEqual([{ variantId: h.variantId1, qty: 1 }]);

    // Cannot cancel once shipped
    await expect(
      h.service.updateAdminOrderStatus(codOrder.id, h.adminId, { status: 'cancelled' })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_STATUS_TRANSITION' });

    const ofd = await h.service.updateAdminOrderStatus(codOrder.id, h.adminId, {
      status: 'out-for-delivery',
    });
    expect(ofd.status).toBe('out-for-delivery');

    const delivered = await h.service.updateAdminOrderStatus(codOrder.id, h.adminId, {
      status: 'delivered',
    });
    expect(delivered.status).toBe('delivered');
    expect(delivered.paymentStatus).toBe('paid');
    expect(h.transitionCalls.at(-1)?.markCodPaid).toBe(true);

    // Terminal state
    await expect(
      h.service.updateAdminOrderStatus(codOrder.id, h.adminId, { status: 'packed' })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_STATUS_TRANSITION' });

    // Non-COD delivered does NOT mark paid via COD shortcut
    const { order: upiOrder } = await h.service.createOrder(h.userA, 'idem-upi-0001', {
      items: [{ variantId: h.variantId2, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'upi',
    });
    await h.service.acceptOrder(upiOrder.id, h.adminId, {
      deliveryDateTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    await h.service.updateAdminOrderStatus(upiOrder.id, h.adminId, { status: 'packed' });
    await h.service.updateAdminOrderStatus(upiOrder.id, h.adminId, { status: 'shipped' });
    await h.service.updateAdminOrderStatus(upiOrder.id, h.adminId, { status: 'out-for-delivery' });
    const upiDelivered = await h.service.updateAdminOrderStatus(upiOrder.id, h.adminId, { status: 'delivered' });
    expect(upiDelivered.paymentStatus).toBe('pending');
    expect(h.transitionCalls.at(-1)?.markCodPaid).toBe(false);

    // Placed -> cancelled and packed -> cancelled allowed
    const { order: cancelA } = await h.service.createOrder(h.userA, 'idem-can-0001', {
      items: [{ variantId: h.variantId1, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'cod',
    });
    const cancelledA = await h.service.updateAdminOrderStatus(cancelA.id, h.adminId, {
      status: 'cancelled',
      cancelReason: 'Customer changed mind',
    });
    expect(cancelledA.status).toBe('cancelled');
    expect(h.transitionCalls.at(-1)?.nextStatus).toBe('cancelled');

    await expect(
      h.service.updateAdminOrderStatus(cancelA.id, h.adminId, { status: 'packed' })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_STATUS_TRANSITION' });

    const { order: cancelB } = await h.service.createOrder(h.userA, 'idem-can-0002', {
      items: [{ variantId: h.variantId1, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'cod',
    });
    await h.service.acceptOrder(cancelB.id, h.adminId, {
      deliveryDateTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    await h.service.updateAdminOrderStatus(cancelB.id, h.adminId, { status: 'packed' });
    const cancelledB = await h.service.updateAdminOrderStatus(cancelB.id, h.adminId, { status: 'cancelled' });
    expect(cancelledB.status).toBe('cancelled');
  });

  it('maps placed -> "new" on admin endpoints and out_for_delivery -> "out-for-delivery"', async () => {
    expect(dbStatusToAdminApi('placed')).toBe('new');
    expect(dbStatusToAdminApi('out_for_delivery')).toBe('out-for-delivery');
    expect(dbStatusToCustomerApi('placed')).toBe('placed');
    expect(dbStatusToCustomerApi('out_for_delivery')).toBe('out-for-delivery');

    const h = createHarness();
    await h.service.createOrder(h.userA, 'idem-map-0001', {
      items: [{ variantId: h.variantId1, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'upi',
    });

    const recent = await h.service.listRecentOrders(5);
    expect(recent[0].status).toBe('new');
    expect(recent[0].school).toBe('DPS');
    expect(recent[0].amount).toBe(500);

    const adminList = await h.service.listAdminOrders({ page: 1, limit: 10, status: 'new' });
    expect(adminList.items).toHaveLength(1);
    expect(adminList.items[0].status).toBe('new');
  });

  it('replays duplicate Idempotency-Key without calling createOrderAtomic twice', async () => {
    const h = createHarness();
    const first = await h.service.createOrder(h.userA, 'idem-replay-01', {
      items: [{ variantId: h.variantId1, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'upi',
    });
    const second = await h.service.createOrder(h.userA, 'idem-replay-01', {
      items: [{ variantId: h.variantId1, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'upi',
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.order.id).toBe(first.order.id);
    expect(second.order.number).toBe(first.order.number);
    expect(h.store.createOrderAtomic).toHaveBeenCalledTimes(1);
  });

  it('enforces address and order ownership (IDOR -> 404) and merges items on reorder', async () => {
    const h = createHarness();
    // User B cannot use User A's address
    await expect(
      h.service.createOrder(h.userB, 'idem-idor-0001', {
        items: [{ variantId: h.variantId1, qty: 1 }],
        addressId: h.addressA.id,
        paymentMethod: 'cod',
      })
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

    const { order } = await h.service.createOrder(h.userA, 'idem-own-0001', {
      items: [{ variantId: h.variantId1, qty: 2 }],
      addressId: h.addressA.id,
      paymentMethod: 'cod',
    });

    // User B cannot view User A's order
    await expect(h.service.getCustomerOrder(h.userB, order.id)).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });

    // User A can reorder, merging into cart
    await h.service.reorder(h.userA, order.id);
    expect(h.cartService.saveCart).toHaveBeenCalledWith(h.userA, {
      items: [{ variantId: h.variantId1, qty: 2 }],
      merge: true,
    });
  });

  it('notifies immediately on COD creation and defers notification for unpaid online orders', async () => {
    const h = createHarness();
    const notifier = {
      notifyNewOrder: vi.fn(async () => undefined),
      notifyOrderStatusChanged: vi.fn(async () => undefined),
    };
    const svc = new OrderService(h.store, h.couponValidator, h.cartService, undefined, notifier);

    const cod = await svc.createOrder(h.userA, 'idem-cod-alert-01', {
      items: [{ variantId: h.variantId1, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'cod',
    });
    expect(notifier.notifyNewOrder).toHaveBeenCalledTimes(1);
    expect(notifier.notifyNewOrder).toHaveBeenCalledWith(cod.order.id);

    notifier.notifyNewOrder.mockClear();

    await svc.createOrder(h.userA, 'idem-upi-alert-01', {
      items: [{ variantId: h.variantId1, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'upi',
    });
    expect(notifier.notifyNewOrder).not.toHaveBeenCalled();

    await svc.createOrder(h.userA, 'idem-card-alert-01', {
      items: [{ variantId: h.variantId1, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'card',
    });
    expect(notifier.notifyNewOrder).not.toHaveBeenCalled();
  });

  it('enforces pincode serviceability on quote and createOrder when checker is configured', async () => {
    const h = createHarness();
    const checker = {
      isServiceable: vi.fn(async (p: string) => p.startsWith('151')),
      assertServiceable: vi.fn(async (p: string) => {
        if (!p.startsWith('151')) {
          throw new AppError(422, 'PINCODE_NOT_SERVICEABLE', 'Bathinda district only');
        }
      }),
    };
    const svc = new OrderService(
      h.store,
      h.couponValidator,
      h.cartService,
      undefined,
      undefined,
      undefined,
      checker
    );

    const qBad = await svc.quote(h.userA, {
      items: [{ variantId: h.variantId1, qty: 1 }],
      pincode: '110001',
    });
    expect(qBad.serviceable).toBe(false);

    const qGood = await svc.quote(h.userA, {
      items: [{ variantId: h.variantId1, qty: 1 }],
      pincode: '151001',
    });
    expect(qGood.serviceable).toBe(true);

    // addressA in harness has pincode 302001 (non-Bathinda) -> rejected at order creation
    await expect(
      svc.createOrder(h.userA, 'idem-pin-blocked-01', {
        items: [{ variantId: h.variantId1, qty: 1 }],
        addressId: h.addressA.id,
        paymentMethod: 'cod',
      })
    ).rejects.toMatchObject({ statusCode: 422, code: 'PINCODE_NOT_SERVICEABLE' });
  });

  it('handles Phase 3 accept fallback phone, reject stock release, auto-refund & fallback, and race condition', async () => {
    const h = createHarness();
    h.setSettings({ shopContactPhone: null });
    const notifier = {
      notifyNewOrder: vi.fn(async () => undefined),
      notifyOrderStatusChanged: vi.fn(async () => undefined),
    };
    const auditLogger = { log: vi.fn(async () => undefined) };
    const refundProcessor = {
      issueRefund: vi.fn(async () => ({
        id: randomUUID(),
        orderId: 'x',
        amount: 450,
        status: 'processed' as const,
        paymentStatus: 'refunded' as const,
        gatewayRefundId: 'rfnd_123',
        processedAt: new Date().toISOString(),
      })),
    };
    const svc = new OrderService(
      h.store,
      h.couponValidator,
      h.cartService,
      undefined,
      notifier,
      auditLogger,
      undefined,
      refundProcessor,
      true
    );

    // 1. Accept falls back to actor phone when shopContactPhone is unset
    const { order: o1 } = await svc.createOrder(h.userA, 'idem-p3-acc-1', {
      items: [{ variantId: h.variantId1, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'cod',
    });
    const futureDt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const acc = await svc.acceptOrder(o1.id, h.adminId, { deliveryDateTime: futureDt });
    expect(acc.status).toBe('accepted');
    expect(acc.adminContactPhone).toBe('+919876500099');
    expect(notifier.notifyOrderStatusChanged).toHaveBeenCalledWith(
      o1.id,
      'accepted',
      [],
      expect.objectContaining({ adminContactPhone: '+919876500099' })
    );
    expect(auditLogger.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'ORDER_ACCEPTED' }));

    // Cannot reject already-accepted order
    await expect(
      svc.rejectOrder(o1.id, h.adminId, { reason: 'Too late now' })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_STATUS_TRANSITION' });

    // 2. Paid online reject triggers auto-refund once & releases stock
    const { order: o2 } = await svc.createOrder(h.userA, 'idem-p3-rej-1', {
      items: [{ variantId: h.variantId1, qty: 2 }],
      addressId: h.addressA.id,
      paymentMethod: 'upi',
    });
    const rawO2 = h.orders.find((o) => o.id === o2.id)!;
    rawO2.payment = {
      id: randomUUID(), orderId: o2.id, provider: 'razorpay', gatewayOrderId: 'ord_1',
      gatewayPaymentId: 'pay_1', amount: 95000, currency: 'INR', status: 'paid', method: 'upi',
      errorCode: null, errorDescription: null, refundedAmount: 0, needsManualRefund: false,
      capturedAt: new Date(), failedAt: null, expiredAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    const rej2 = await svc.rejectOrder(o2.id, h.adminId, { reason: 'Size out of stock' });
    expect(rej2.status).toBe('rejected');
    expect(refundProcessor.issueRefund).toHaveBeenCalledOnce();
    expect(h.releasedItems).toContainEqual({ variantId: h.variantId1, qty: 2 });
    expect(notifier.notifyOrderStatusChanged).toHaveBeenCalledWith(
      o2.id,
      'rejected',
      [],
      { reason: 'Size out of stock' }
    );

    // 3. Gateway refund failure falls back to needsManualRefund=true without rolling back rejection
    refundProcessor.issueRefund.mockRejectedValueOnce(new Error('Razorpay down'));
    const { order: o3 } = await svc.createOrder(h.userA, 'idem-p3-rej-2', {
      items: [{ variantId: h.variantId2, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'card',
    });
    const rawO3 = h.orders.find((o) => o.id === o3.id)!;
    rawO3.payment = {
      id: randomUUID(), orderId: o3.id, provider: 'razorpay', gatewayOrderId: 'ord_2',
      gatewayPaymentId: 'pay_2', amount: 75000, currency: 'INR', status: 'paid', method: 'card',
      errorCode: null, errorDescription: null, refundedAmount: 0, needsManualRefund: false,
      capturedAt: new Date(), failedAt: null, expiredAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    const rej3 = await svc.rejectOrder(o3.id, h.adminId, { reason: 'Damaged batch' });
    expect(rej3.status).toBe('rejected');
    expect(rej3.needsManualRefund).toBe(true);
    expect(h.manualRefundOrderIds).toContain(o3.id);

    // 4. AUTO_REFUND_ON_REJECT=false skips gateway and flags manual review immediately
    refundProcessor.issueRefund.mockClear();
    const svcManual = new OrderService(
      h.store, h.couponValidator, h.cartService, undefined, notifier, auditLogger, undefined, refundProcessor, false
    );
    const { order: o4 } = await svcManual.createOrder(h.userA, 'idem-p3-rej-3', {
      items: [{ variantId: h.variantId2, qty: 1 }],
      addressId: h.addressA.id,
      paymentMethod: 'upi',
    });
    const rawO4 = h.orders.find((o) => o.id === o4.id)!;
    rawO4.payment = {
      id: randomUUID(), orderId: o4.id, provider: 'razorpay', gatewayOrderId: 'ord_3',
      gatewayPaymentId: 'pay_3', amount: 75000, currency: 'INR', status: 'paid', method: 'upi',
      errorCode: null, errorDescription: null, refundedAmount: 0, needsManualRefund: false,
      capturedAt: new Date(), failedAt: null, expiredAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    const rej4 = await svcManual.rejectOrder(o4.id, h.adminId, { reason: 'Manual review test' });
    expect(rej4.status).toBe('rejected');
    expect(rej4.needsManualRefund).toBe(true);
    expect(refundProcessor.issueRefund).not.toHaveBeenCalled();
  });
});
