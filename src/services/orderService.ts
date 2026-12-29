import type { OrderStatus } from '@prisma/client';
import type {
  OrderStore,
  OrderWithDetails,
  RecentOrderRecord,
} from '../repositories/OrderRepository';
import type { ContentService } from './contentService';
import type { UserService, CartDto } from './userService';
import type { CheckoutPaymentDto, PaymentService } from './paymentService';
import type { EventNotifier } from './notificationService';
import type { AuditLogger } from './auditService';
import type { PincodeChecker } from './pincodeService';
import type { AfterSaleService } from './afterSaleService';
import type { OrderEventBus } from './orderEventBus';
import { Sentry } from '../instrument';
import type {
  AcceptOrderInput,
  AdminOrderListQuery,
  CheckoutQuoteInput,
  CreateOrderInput,
  CustomerOrderListQuery,
  RejectOrderInput,
  UpdateOrderStatusInput,
} from '../validators/order.schema';
import { AppError } from '../utils/AppError';
import { buildPagination } from '../utils/pagination';
import { paiseToRupees } from '../utils/money';

export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  placed: ['accepted', 'rejected', 'cancelled'],
  accepted: ['packed', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  shipped: ['out_for_delivery'],
  out_for_delivery: ['delivered'],
  delivered: [],
  cancelled: [],
  rejected: [],
};

export function apiStatusToDb(status: string): OrderStatus {
  if (status === 'new') return 'placed';
  if (status === 'out-for-delivery') return 'out_for_delivery';
  return status as OrderStatus;
}

export function dbStatusToCustomerApi(status: OrderStatus): string {
  return status === 'out_for_delivery' ? 'out-for-delivery' : status;
}

export function dbStatusToAdminApi(status: OrderStatus): string {
  if (status === 'placed') return 'new';
  if (status === 'out_for_delivery') return 'out-for-delivery';
  return status;
}

export interface OrderDto {
  id: string;
  number: string;
  status: string;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  paymentMethod: string;
  paymentStatus: string;
  addressSnapshot: unknown;
  couponCode: string | null;
  courier: string | null;
  trackingNumber: string | null;
  eta: string | null;
  cancelReason: string | null;
  deliveryDateTime: string | null;
  adminContactPhone: string | null;
  acceptedAt: string | null;
  rejectedAt: string | null;
  needsManualRefund?: boolean;
  createdAt: string;
  updatedAt: string;
  items: Array<{
    id: string;
    variantId: string;
    nameSnapshot: string;
    imageSnapshot: string | null;
    size: string;
    schoolSnapshot: string;
    price: number;
    qty: number;
  }>;
  events: Array<{
    id: string;
    status: string;
    note: string | null;
    createdAt: string;
  }>;
  payment?: CheckoutPaymentDto | null;
}

export interface RecentOrderDto {
  id: string;
  school: string;
  schoolFull: string;
  item: string;
  time: string;
  amount: number;
  status: string;
}

export interface CheckoutQuoteDto {
  items: Array<{
    variantId: string;
    name: string;
    size: string;
    qty: number;
    price: number;
    lineTotal: number;
    available: number;
    inStock: boolean;
  }>;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  couponCode: string | null;
  hasStockIssues: boolean;
  serviceable?: boolean;
}

function toOrderDto(order: OrderWithDetails, forAdmin: boolean): OrderDto {
  const mapStatus = forAdmin ? dbStatusToAdminApi : dbStatusToCustomerApi;
  return {
    id: order.id,
    number: order.number,
    status: mapStatus(order.status),
    subtotal: paiseToRupees(order.subtotal),
    discount: paiseToRupees(order.discount),
    deliveryFee: paiseToRupees(order.deliveryFee),
    total: paiseToRupees(order.total),
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    addressSnapshot: order.addressSnapshot,
    couponCode: order.couponCode,
    courier: order.courier,
    trackingNumber: order.trackingNumber,
    eta: order.eta,
    cancelReason: order.cancelReason,
    deliveryDateTime: order.deliveryDateTime ? order.deliveryDateTime.toISOString() : null,
    adminContactPhone: order.adminContactPhone ?? null,
    acceptedAt: order.acceptedAt ? order.acceptedAt.toISOString() : null,
    rejectedAt: order.rejectedAt ? order.rejectedAt.toISOString() : null,
    ...(order.payment ? { needsManualRefund: order.payment.needsManualRefund } : {}),
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    items: order.items.map((it) => ({
      id: it.id,
      variantId: it.variantId,
      nameSnapshot: it.nameSnapshot,
      imageSnapshot: it.imageSnapshot,
      size: it.size,
      schoolSnapshot: it.schoolSnapshot,
      price: paiseToRupees(it.price),
      qty: it.qty,
    })),
    events: order.events.map((ev) => ({
      id: ev.id,
      status: mapStatus(ev.status),
      note: ev.note,
      createdAt: ev.createdAt.toISOString(),
    })),
  };
}

function toRecentOrderDto(order: RecentOrderRecord): RecentOrderDto {
  const first = order.items[0];
  const extraCount = order.items.length > 1 ? ` +${order.items.length - 1} more` : '';
  return {
    id: order.id,
    school: first?.variant.product.school?.shortName ?? first?.schoolSnapshot ?? 'Universal',
    schoolFull: first?.variant.product.school?.name ?? first?.schoolSnapshot ?? 'Universal',
    item: first ? `${first.nameSnapshot}${extraCount}` : '',
    time: order.createdAt.toISOString(),
    amount: paiseToRupees(order.total),
    status: dbStatusToAdminApi(order.status),
  };
}

function mergeOrderItems(items: Array<{ variantId: string; qty: number }>) {
  const map = new Map<string, number>();
  for (const it of items) {
    map.set(it.variantId, (map.get(it.variantId) ?? 0) + it.qty);
  }
  return [...map.entries()].map(([variantId, qty]) => ({ variantId, qty }));
}

function computeDeliveryFeePaise(
  subtotalPaise: number,
  deliveryFeePaise: number,
  freeDeliveryAbovePaise: number | null
): number {
  if (freeDeliveryAbovePaise !== null && subtotalPaise >= freeDeliveryAbovePaise) {
    return 0;
  }
  return deliveryFeePaise;
}

export class OrderService {
  constructor(
    private readonly orderStore: OrderStore,
    private readonly couponValidator: Pick<ContentService, 'validateAndComputeCouponDiscount'>,
    private readonly cartService: Pick<UserService, 'saveCart'>,
    private readonly paymentService?: Pick<PaymentService, 'createGatewayOrderForOrder'>,
    private readonly notifier?: Pick<EventNotifier, 'notifyNewOrder' | 'notifyOrderStatusChanged'>,
    private readonly auditLogger?: AuditLogger,
    private readonly pincodeChecker?: PincodeChecker,
    private readonly refundProcessor?: Pick<AfterSaleService, 'issueRefund'>,
    private readonly autoRefundOnReject = true,
    private readonly orderEventBus?: OrderEventBus
  ) {}

  private publishOrderUpdated(order: OrderWithDetails, needsManualRefundOverride?: boolean): void {
    if (!this.orderEventBus) return;
    this.orderEventBus.publish({
      id: order.id,
      number: order.number,
      status: dbStatusToCustomerApi(order.status),
      deliveryDateTime: order.deliveryDateTime ? order.deliveryDateTime.toISOString() : null,
      adminContactPhone: order.adminContactPhone ?? null,
      cancelReason: order.cancelReason ?? null,
      ...(needsManualRefundOverride !== undefined
        ? { needsManualRefund: needsManualRefundOverride }
        : order.payment
        ? { needsManualRefund: order.payment.needsManualRefund }
        : {}),
      updatedAt: order.updatedAt.toISOString(),
    });
  }

  subscribeOrderUpdates(
    orderId: string,
    listener: (event: import('./orderEventBus').OrderUpdatedEvent) => void
  ): () => void {
    if (!this.orderEventBus) return () => undefined;
    return this.orderEventBus.subscribe(orderId, listener);
  }

  async quote(userId: string, input: CheckoutQuoteInput): Promise<CheckoutQuoteDto> {
    const merged = mergeOrderItems(input.items);
    const variants = await this.orderStore.getPricedVariants(merged.map((i) => i.variantId));
    const byId = new Map(variants.map((v) => [v.id, v]));

    let subtotalPaise = 0;
    let hasStockIssues = false;
    const quotedItems = merged.map((reqItem) => {
      const v = byId.get(reqItem.variantId);
      if (!v) {
        throw new AppError(404, 'NOT_FOUND', `Variant not found or unavailable: ${reqItem.variantId}`);
      }
      const available = Math.max(0, v.stock - v.reserved);
      const inStock = available >= reqItem.qty;
      if (!inStock) hasStockIssues = true;
      const lineTotalPaise = v.price * reqItem.qty;
      subtotalPaise += lineTotalPaise;

      return {
        variantId: v.id,
        name: v.product.name,
        size: v.size,
        qty: reqItem.qty,
        price: paiseToRupees(v.price),
        lineTotal: paiseToRupees(lineTotalPaise),
        available,
        inStock,
      };
    });

    let discountPaise = 0;
    let appliedCode: string | null = null;
    if (input.couponCode) {
      const res = await this.couponValidator.validateAndComputeCouponDiscount(
        input.couponCode,
        userId,
        subtotalPaise
      );
      discountPaise = res.discountPaise;
      appliedCode = res.code;
    }

    const settings = await this.orderStore.getSettings();
    const deliveryFeePaise = computeDeliveryFeePaise(
      subtotalPaise - discountPaise,
      settings.deliveryFee,
      settings.freeDeliveryAbove
    );
    const totalPaise = Math.max(0, subtotalPaise - discountPaise + deliveryFeePaise);
    const serviceable =
      input.pincode && this.pincodeChecker
        ? await this.pincodeChecker.isServiceable(input.pincode)
        : undefined;

    return {
      items: quotedItems,
      subtotal: paiseToRupees(subtotalPaise),
      discount: paiseToRupees(discountPaise),
      deliveryFee: paiseToRupees(deliveryFeePaise),
      total: paiseToRupees(totalPaise),
      couponCode: appliedCode,
      hasStockIssues,
      ...(serviceable !== undefined ? { serviceable } : {}),
    };
  }

  async createOrder(
    userId: string,
    idempotencyKey: string,
    input: CreateOrderInput
  ): Promise<{ order: OrderDto; created: boolean }> {
    // 1. Idempotency check BEFORE reserving stock or redeeming coupons
    const existing = await this.orderStore.findByIdempotencyKey(userId, idempotencyKey);
    if (existing) {
      const dto = toOrderDto(existing, false);
      if (this.paymentService && existing.paymentMethod !== 'cod' && existing.paymentStatus === 'pending') {
        dto.payment = await this.paymentService.createGatewayOrderForOrder({
          orderId: existing.id,
          orderNumber: existing.number,
          amountPaise: existing.total,
          existingGatewayOrderId: existing.payment?.gatewayOrderId ?? null,
        });
      }
      return { order: dto, created: false };
    }

    // 2. Verify address belongs to authenticated user (IDOR safe -> 404) & still serviceable
    const address = await this.orderStore.findUserAddress(userId, input.addressId);
    if (!address) {
      throw new AppError(404, 'NOT_FOUND', 'Address not found');
    }
    if (this.pincodeChecker) {
      await this.pincodeChecker.assertServiceable(address.pincode);
    }

    // 3. Recompute all prices strictly from database (ignore any client-sent prices/totals)
    const merged = mergeOrderItems(input.items);
    const variants = await this.orderStore.getPricedVariants(merged.map((i) => i.variantId));
    const byId = new Map(variants.map((v) => [v.id, v]));

    let subtotalPaise = 0;
    const orderItems = merged.map((reqItem) => {
      const v = byId.get(reqItem.variantId);
      if (!v) {
        throw new AppError(404, 'NOT_FOUND', `Variant not found or unavailable: ${reqItem.variantId}`);
      }
      subtotalPaise += v.price * reqItem.qty;
      return {
        variantId: v.id,
        nameSnapshot: v.product.name,
        imageSnapshot: v.product.images[0]?.url ?? null,
        size: v.size,
        schoolSnapshot: v.product.school?.shortName ?? v.product.school?.name ?? 'Universal',
        price: v.price,
        qty: reqItem.qty,
      };
    });

    // 4. Server-side coupon validation & delivery fee calculation
    let discountPaise = 0;
    let couponId: string | null = null;
    let couponCode: string | null = null;
    if (input.couponCode) {
      const res = await this.couponValidator.validateAndComputeCouponDiscount(
        input.couponCode,
        userId,
        subtotalPaise
      );
      discountPaise = res.discountPaise;
      couponId = res.couponId;
      couponCode = res.code;
    }

    const settings = await this.orderStore.getSettings();
    const deliveryFeePaise = computeDeliveryFeePaise(
      subtotalPaise - discountPaise,
      settings.deliveryFee,
      settings.freeDeliveryAbove
    );
    const totalPaise = Math.max(0, subtotalPaise - discountPaise + deliveryFeePaise);

    // 5. Atomic DB transaction (reserve stock + sequence + snapshots + event + coupon redemption + cart clear)
    const { order, created } = await this.orderStore.createOrderAtomic({
      userId,
      idempotencyKey,
      paymentMethod: input.paymentMethod,
      addressSnapshot: {
        name: address.name,
        phone: address.phone,
        line: address.line,
        city: address.city,
        state: address.state,
        pincode: address.pincode,
      },
      items: merged,
      orderItems,
      subtotalPaise,
      discountPaise,
      deliveryFeePaise,
      totalPaise,
      couponId,
      couponCode,
    });

    const dto = toOrderDto(order, false);
    if (this.paymentService && order.paymentMethod !== 'cod' && order.paymentStatus === 'pending') {
      dto.payment = await this.paymentService.createGatewayOrderForOrder({
        orderId: order.id,
        orderNumber: order.number,
        amountPaise: order.total,
        existingGatewayOrderId: order.payment?.gatewayOrderId ?? null,
      });
    } else if (order.paymentMethod === 'cod') {
      dto.payment = null;
    }

    if (created && order.paymentMethod === 'cod' && this.notifier) {
      await this.notifier.notifyNewOrder(order.id).catch((err) => {
        Sentry.captureException(err, { extra: { orderId: order.id, hook: 'notifyNewOrder' } });
      });
    }

    return { order: dto, created };
  }

  async listCustomerOrders(
    userId: string,
    query: CustomerOrderListQuery
  ): Promise<{ items: OrderDto[]; total: number }> {
    const pg = buildPagination(query.page, query.limit);
    const dbStatus = query.status ? apiStatusToDb(query.status) : undefined;
    const { items, total } = await this.orderStore.listCustomerOrders(
      userId,
      dbStatus,
      pg.skip,
      pg.limit
    );
    return { items: items.map((o) => toOrderDto(o, false)), total };
  }

  async getCustomerOrder(userId: string, orderId: string): Promise<OrderDto> {
    const order = await this.orderStore.findCustomerOrderById(userId, orderId);
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found');
    return toOrderDto(order, false);
  }

  async reorder(userId: string, orderId: string): Promise<CartDto> {
    const order = await this.orderStore.findCustomerOrderById(userId, orderId);
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found');
    return this.cartService.saveCart(userId, {
      items: order.items.map((it) => ({ variantId: it.variantId, qty: Math.min(50, it.qty) })),
      merge: true,
    });
  }

  async listRecentOrders(limit: number): Promise<RecentOrderDto[]> {
    const rows = await this.orderStore.listRecentOrders(limit);
    return rows.map(toRecentOrderDto);
  }

  async listAdminOrders(
    query: AdminOrderListQuery
  ): Promise<{ items: OrderDto[]; total: number }> {
    const pg = buildPagination(query.page, query.limit);
    const dbStatus = query.status ? apiStatusToDb(query.status) : undefined;
    const { items, total } = await this.orderStore.listAdminOrders({
      status: dbStatus,
      query: query.query,
      skip: pg.skip,
      take: pg.limit,
    });
    return { items: items.map((o) => toOrderDto(o, true)), total };
  }

  async getAdminOrder(orderId: string): Promise<OrderDto> {
    const order = await this.orderStore.findAdminOrderById(orderId);
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found');
    return toOrderDto(order, true);
  }

  async updateAdminOrderStatus(
    orderId: string,
    actorId: string,
    input: UpdateOrderStatusInput
  ): Promise<OrderDto> {
    const order = await this.orderStore.findAdminOrderById(orderId);
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found');

    const nextStatus = apiStatusToDb(input.status);
    const allowed = ALLOWED_ORDER_TRANSITIONS[order.status] ?? [];
    if (!allowed.includes(nextStatus)) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Cannot move order from "${dbStatusToAdminApi(order.status)}" to "${input.status}"`
      );
    }

    const updated = await this.orderStore.transitionOrderStatus({
      orderId,
      expectedCurrentStatus: order.status,
      nextStatus,
      actorId,
      courier: input.courier,
      trackingNumber: input.trackingNumber,
      eta: input.eta,
      note: input.note,
      cancelReason: input.cancelReason,
      markCodPaid: nextStatus === 'delivered' && order.paymentMethod === 'cod',
      items: order.items.map((it) => ({ variantId: it.variantId, qty: it.qty })),
    });

    if (this.notifier) {
      await this.notifier
        .notifyOrderStatusChanged(
          orderId,
          input.status,
          nextStatus === 'shipped' ? order.items.map((it) => it.variantId) : []
        )
        .catch((err) => {
          Sentry.captureException(err, { extra: { orderId, hook: 'notifyOrderStatusChanged' } });
        });
    }
    if (this.auditLogger) {
      await this.auditLogger.log({
        actorId,
        action: 'ORDER_STATUS_UPDATED',
        entity: 'order',
        entityId: orderId,
        before: { status: dbStatusToAdminApi(order.status) },
        after: {
          status: input.status,
          courier: input.courier ?? updated.courier,
          trackingNumber: input.trackingNumber ?? updated.trackingNumber,
        },
      });
    }

    this.publishOrderUpdated(updated);
    return toOrderDto(updated, true);
  }

  async acceptOrder(
    orderId: string,
    actorId: string,
    input: AcceptOrderInput
  ): Promise<OrderDto> {
    const order = await this.orderStore.findAdminOrderById(orderId);
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found');
    if (order.status !== 'placed') {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Cannot accept order in "${dbStatusToAdminApi(order.status)}" status`
      );
    }

    // Prefer shared shop contact phone; fall back to accepting actor's phone
    const settings = await this.orderStore.getSettings();
    const adminContactPhone =
      settings.shopContactPhone?.trim() || (await this.orderStore.findActorPhone(actorId)) || null;

    const updated = await this.orderStore.acceptOrderAtomic({
      orderId,
      actorId,
      deliveryDateTime: input.deliveryDateTime,
      adminContactPhone,
      note: input.note,
    });

    if (this.notifier) {
      await this.notifier
        .notifyOrderStatusChanged(orderId, 'accepted', [], {
          deliveryDateTime: updated.deliveryDateTime ? updated.deliveryDateTime.toISOString() : null,
          adminContactPhone: updated.adminContactPhone,
        })
        .catch((err) => {
          Sentry.captureException(err, { extra: { orderId, hook: 'notifyOrderAccepted' } });
        });
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        actorId,
        action: 'ORDER_ACCEPTED',
        entity: 'order',
        entityId: orderId,
        before: { status: dbStatusToAdminApi(order.status) },
        after: {
          status: 'accepted',
          deliveryDateTime: updated.deliveryDateTime?.toISOString() ?? null,
          adminContactPhone: updated.adminContactPhone,
        },
      });
    }

    this.publishOrderUpdated(updated);
    return toOrderDto(updated, true);
  }

  async rejectOrder(
    orderId: string,
    actorId: string,
    input: RejectOrderInput
  ): Promise<OrderDto> {
    const order = await this.orderStore.findAdminOrderById(orderId);
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found');
    if (order.status !== 'placed') {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Cannot reject order in "${dbStatusToAdminApi(order.status)}" status`
      );
    }

    const updated = await this.orderStore.rejectOrderAtomic({
      orderId,
      actorId,
      reason: input.reason,
      items: order.items.map((it) => ({ variantId: it.variantId, qty: it.qty })),
    });

    // Refund handling for paid online orders (never rolls back rejection on failure)
    let refundOutcome: 'refunded' | 'manual_review' | 'not_applicable' = 'not_applicable';
    const isPaidOnline =
      order.payment?.provider === 'razorpay' &&
      (order.payment.status === 'paid' || order.payment.status === 'partially_refunded');

    if (isPaidOnline) {
      if (this.autoRefundOnReject && this.refundProcessor) {
        try {
          await this.refundProcessor.issueRefund(orderId, actorId, { reason: input.reason });
          refundOutcome = 'refunded';
        } catch (err) {
          refundOutcome = 'manual_review';
          Sentry.captureException(err, {
            extra: { orderId, hook: 'autoRefundOnReject' },
          });
          await this.orderStore.markPaymentNeedsManualRefund(orderId).catch((markErr) => {
            Sentry.captureException(markErr, {
              extra: { orderId, hook: 'markPaymentNeedsManualRefund' },
            });
          });
        }
      } else {
        refundOutcome = 'manual_review';
        await this.orderStore.markPaymentNeedsManualRefund(orderId).catch((markErr) => {
          Sentry.captureException(markErr, {
            extra: { orderId, hook: 'markPaymentNeedsManualRefund' },
          });
        });
      }
    }

    if (this.notifier) {
      await this.notifier
        .notifyOrderStatusChanged(orderId, 'rejected', [], { reason: input.reason })
        .catch((err) => {
          Sentry.captureException(err, { extra: { orderId, hook: 'notifyOrderRejected' } });
        });
    }

    if (this.auditLogger) {
      await this.auditLogger.log({
        actorId,
        action: 'ORDER_REJECTED',
        entity: 'order',
        entityId: orderId,
        before: { status: dbStatusToAdminApi(order.status) },
        after: {
          status: 'rejected',
          reason: input.reason,
          refundOutcome,
        },
      });
    }

    const dto = toOrderDto(updated, true);
    if (refundOutcome === 'manual_review') {
      dto.needsManualRefund = true;
      this.publishOrderUpdated(updated, true);
    } else if (refundOutcome === 'refunded') {
      const refreshed = await this.orderStore.findAdminOrderById(orderId);
      if (refreshed) {
        this.publishOrderUpdated(refreshed);
        return toOrderDto(refreshed, true);
      }
      this.publishOrderUpdated(updated);
    } else {
      this.publishOrderUpdated(updated);
    }
    return dto;
  }
}
