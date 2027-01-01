import type { ExchangeStatus, UserRole } from '@prisma/client';
import type {
  AfterSaleStore,
  ExchangeWithDetails,
} from '../repositories/AfterSaleRepository';
import type { PaymentGatewayProvider } from './paymentGateway';
import type { EventNotifier } from './notificationService';
import type { AuditLogger } from './auditService';
import { Sentry } from '../instrument';
import type {
  AdminExchangeListQuery,
  CancelOrderInput,
  CreateExchangeInput,
  IssueRefundInput,
  UpdateExchangeStatusInput,
} from '../validators/afterSale.schema';
import { AppError } from '../utils/AppError';
import { buildPagination } from '../utils/pagination';
import { paiseToRupees, rupeesToPaise } from '../utils/money';
import {
  generateInvoicePdfBuffer,
  sanitizeInvoiceFilename,
  type InvoiceAddressSnapshot,
} from '../utils/pdfInvoice';

export const ALLOWED_EXCHANGE_TRANSITIONS: Record<ExchangeStatus, ExchangeStatus[]> = {
  requested: ['approved', 'rejected'],
  approved: ['completed', 'rejected'],
  rejected: [],
  completed: [],
};

export interface ExchangeDto {
  id: string;
  orderId: string;
  orderNumber: string;
  orderItemId: string;
  originalVariantId: string;
  originalItemName: string;
  originalSize: string;
  requestedVariantId: string;
  requestedProductName: string;
  requestedSize: string;
  requestedColor: string;
  qty: number;
  reason: string;
  status: ExchangeStatus;
  adminNote: string | null;
  restockReturned: boolean;
  customer: {
    id: string;
    name: string;
    phone: string | null;
  };
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RefundResultDto {
  id: string;
  orderId: string;
  amount: number;
  status: string;
  paymentStatus: string;
  gatewayRefundId: string | null;
  processedAt: string | null;
}

export interface CancelResultDto {
  id: string;
  number: string;
  status: string;
  cancelReason: string | null;
  needsManualRefund: boolean;
}

function toExchangeDto(row: ExchangeWithDetails): ExchangeDto {
  return {
    id: row.id,
    orderId: row.orderId,
    orderNumber: row.order.number,
    orderItemId: row.orderItemId,
    originalVariantId: row.orderItem.variantId,
    originalItemName: row.orderItem.nameSnapshot,
    originalSize: row.orderItem.size,
    requestedVariantId: row.requestedVariantId,
    requestedProductName: row.requestedVariant.product.name,
    requestedSize: row.requestedVariant.size,
    requestedColor: row.requestedVariant.color,
    qty: row.qty,
    reason: row.reason,
    status: row.status,
    adminNote: row.adminNote,
    restockReturned: row.restockReturned,
    customer: {
      id: row.user.id,
      name: row.user.name,
      phone: row.user.phone,
    },
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface SellerInvoiceConfig {
  name: string;
  address: string;
  gstin: string;
}

export class AfterSaleService {
  constructor(
    private readonly store: AfterSaleStore,
    private readonly gateway: Pick<PaymentGatewayProvider, 'initiateRefund'>,
    private readonly seller: SellerInvoiceConfig,
    private readonly notifier?: Pick<EventNotifier, 'notifyExchangeRequest'> &
      Partial<Pick<EventNotifier, 'notifyOrderStatusChanged'>>,
    private readonly auditLogger?: AuditLogger
  ) {}

  async cancelOrder(
    userId: string,
    orderId: string,
    input: CancelOrderInput
  ): Promise<CancelResultDto> {
    const order = await this.store.findOrderForCustomer(userId, orderId);
    if (!order) {
      throw new AppError(404, 'NOT_FOUND', 'Order not found');
    }

    if (order.status !== 'placed' && order.status !== 'packed') {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Cannot cancel order in "${order.status}" status`
      );
    }

    const { order: cancelled, needsManualRefund } = await this.store.cancelOrderAtomic({
      orderId,
      userId,
      reason: input.reason,
      items: order.items.map((it) => ({ variantId: it.variantId, qty: it.qty })),
    });

    if (this.notifier?.notifyOrderStatusChanged) {
      await this.notifier
        .notifyOrderStatusChanged(cancelled.id, 'cancelled', [], { reason: input.reason })
        .catch((err) => {
          Sentry.captureException(err, {
            extra: { orderId: cancelled.id, hook: 'notifyOrderCancelled' },
          });
        });
    }

    return {
      id: cancelled.id,
      number: cancelled.number,
      status: cancelled.status,
      cancelReason: cancelled.cancelReason,
      needsManualRefund,
    };
  }

  async requestExchange(
    userId: string,
    orderId: string,
    input: CreateExchangeInput,
    now: Date = new Date()
  ): Promise<ExchangeDto> {
    const order = await this.store.findOrderForCustomer(userId, orderId);
    if (!order) {
      throw new AppError(404, 'NOT_FOUND', 'Order not found');
    }

    if (order.status !== 'delivered') {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        'Exchanges can only be requested for delivered orders'
      );
    }

    const settings = await this.store.getSettings();
    const deliveredEvent = [...order.events]
      .reverse()
      .find((ev) => ev.status === 'delivered');
    const deliveredAt = deliveredEvent?.createdAt ?? order.updatedAt;
    const deadlineMs = deliveredAt.getTime() + settings.exchangeDays * 24 * 60 * 60 * 1000;
    if (now.getTime() > deadlineMs) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Exchange window of ${settings.exchangeDays} days has expired`
      );
    }

    const orderItem = order.items.find((it) => it.id === input.orderItemId);
    if (!orderItem) {
      throw new AppError(404, 'NOT_FOUND', 'Order item not found in this order');
    }

    if (input.requestedVariantId === orderItem.variantId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Requested variant must be different from original variant');
    }

    const requestedVariant = await this.store.findVariantForExchange(input.requestedVariantId);
    if (!requestedVariant || requestedVariant.product.deletedAt || requestedVariant.product.draft) {
      throw new AppError(404, 'NOT_FOUND', 'Requested replacement variant not found or unavailable');
    }

    // Security & accounting rule: same product only (prevents free upgrades to pricier products)
    if (requestedVariant.productId !== orderItem.variant.productId) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Exchange replacement must belong to the same product'
      );
    }

    const alreadyRequested = await this.store.sumActiveExchangeQty(orderItem.id);
    const remaining = orderItem.qty - alreadyRequested;
    if (input.qty > remaining) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Only ${Math.max(0, remaining)} unit(s) remain eligible for exchange on this item`
      );
    }

    const created = await this.store.createExchangeRequest({
      orderId,
      orderItemId: orderItem.id,
      userId,
      requestedVariantId: input.requestedVariantId,
      qty: input.qty,
      reason: input.reason,
    });

    if (this.notifier) {
      await this.notifier.notifyExchangeRequest(created.id).catch((err) => {
        Sentry.captureException(err, { extra: { exchangeId: created.id, hook: 'notifyExchangeRequest' } });
      });
    }

    return toExchangeDto(created);
  }

  async listAdminExchanges(
    query: AdminExchangeListQuery
  ): Promise<{ items: ExchangeDto[]; total: number }> {
    const pg = buildPagination(query.page, query.limit);
    const { items, total } = await this.store.listAdminExchanges(query.status, pg.skip, pg.limit);
    return { items: items.map(toExchangeDto), total };
  }

  async updateExchangeStatus(
    exchangeId: string,
    actorId: string,
    input: UpdateExchangeStatusInput
  ): Promise<ExchangeDto> {
    const existing = await this.store.findExchangeById(exchangeId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Exchange request not found');
    }

    const allowed = ALLOWED_EXCHANGE_TRANSITIONS[existing.status] ?? [];
    if (!allowed.includes(input.status)) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Cannot move exchange from "${existing.status}" to "${input.status}"`
      );
    }

    const updated = await this.store.transitionExchangeAtomic({
      exchangeId,
      expectedCurrentStatus: existing.status,
      nextStatus: input.status,
      actorId,
      adminNote: input.adminNote,
      restockReturned: input.restockReturned,
    });

    return toExchangeDto(updated);
  }

  async issueRefund(
    orderId: string,
    actorId: string,
    input: IssueRefundInput
  ): Promise<RefundResultDto> {
    const order = await this.store.findOrderById(orderId);
    if (!order || !order.payment) {
      throw new AppError(404, 'NOT_FOUND', 'Order not found');
    }
    if (order.payment.provider !== 'razorpay') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Only paid online orders can be refunded via gateway');
    }
    if (order.payment.status !== 'paid' && order.payment.status !== 'partially_refunded') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Order payment is not eligible for refund');
    }
    if (!order.payment.gatewayPaymentId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Missing gateway payment reference for refund');
    }

    const remainingPaise = order.payment.amount - order.payment.refundedAmount;
    const requestedPaise =
      input.amount !== undefined ? rupeesToPaise(input.amount) : remainingPaise;

    if (requestedPaise <= 0 || requestedPaise > remainingPaise) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Refund exceeds remaining refundable balance (Rs. ${paiseToRupees(Math.max(0, remainingPaise)).toFixed(2)})`
      );
    }

    // Reserve refund amount atomically BEFORE external gateway call
    const reserved = await this.store.reserveRefundAtomic({
      orderId,
      amountPaise: requestedPaise,
      reason: input.reason,
      actorId,
    });

    let gatewayRefund: { refundId: string; status: string };
    try {
      gatewayRefund = await this.gateway.initiateRefund({
        gatewayPaymentId: order.payment.gatewayPaymentId,
        amountPaise: requestedPaise,
        notes: { orderId, orderNumber: reserved.orderNumber, reason: input.reason },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Refund gateway error';
      await this.store.rollbackFailedRefund({
        refundId: reserved.refund.id,
        orderId,
        amountPaise: requestedPaise,
        errorMessage: msg,
      });
      throw new AppError(502, 'INTERNAL_ERROR', `Refund failed at gateway: ${msg}`);
    }

    const finalized = await this.store.finalizeRefundSuccess({
      refundId: reserved.refund.id,
      orderId,
      gatewayRefundId: gatewayRefund.refundId,
      actorId,
    });

    if (this.auditLogger) {
      await this.auditLogger.log({
        actorId,
        action: 'REFUND_ISSUED',
        entity: 'order',
        entityId: orderId,
        before: {
          refundedAmount: paiseToRupees(order.payment.refundedAmount),
          paymentStatus: order.payment.status,
        },
        after: {
          refundId: finalized.refund.id,
          gatewayRefundId: finalized.refund.gatewayRefundId,
          amount: paiseToRupees(finalized.refund.amount),
          reason: input.reason,
          paymentStatus: finalized.paymentStatus,
        },
      });
    }

    return {
      id: finalized.refund.id,
      orderId,
      amount: paiseToRupees(finalized.refund.amount),
      status: finalized.refund.status,
      paymentStatus: finalized.paymentStatus,
      gatewayRefundId: finalized.refund.gatewayRefundId,
      processedAt: finalized.refund.processedAt ? finalized.refund.processedAt.toISOString() : null,
    };
  }

  async generateInvoice(
    requester: { id: string; role: UserRole },
    orderId: string
  ): Promise<{ filename: string; buffer: Buffer }> {
    const isStaff = requester.role === 'staff' || requester.role === 'admin';
    const order = isStaff
      ? await this.store.findOrderById(orderId)
      : await this.store.findOrderForCustomer(requester.id, orderId);

    if (!order) {
      throw new AppError(404, 'NOT_FOUND', 'Order not found');
    }

    const address = (
      order.addressSnapshot && typeof order.addressSnapshot === 'object'
        ? order.addressSnapshot
        : {}
    ) as InvoiceAddressSnapshot;

    const buffer = await generateInvoicePdfBuffer({
      orderNumber: order.number,
      createdAt: order.createdAt,
      status: order.status === 'out_for_delivery' ? 'out-for-delivery' : order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      subtotalPaise: order.subtotal,
      discountPaise: order.discount,
      deliveryFeePaise: order.deliveryFee,
      totalPaise: order.total,
      couponCode: order.couponCode,
      address,
      items: order.items.map((it) => ({
        nameSnapshot: it.nameSnapshot,
        size: it.size,
        schoolSnapshot: it.schoolSnapshot,
        qty: it.qty,
        pricePaise: it.price,
      })),
      seller: this.seller,
    });

    return {
      filename: sanitizeInvoiceFilename(order.number),
      buffer,
    };
  }
}
