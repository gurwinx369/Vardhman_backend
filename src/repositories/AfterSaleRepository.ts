import type {
  ExchangeRequest,
  ExchangeStatus,
  Order,
  OrderEvent,
  OrderItem,
  Payment,
  Prisma,
  PrismaClient,
  Product,
  ProductVariant,
  Refund,
  Setting,
  User,
} from '@prisma/client';
import {
  deductReservedOnShip,
  releaseReservedStock,
  reserveStock,
} from './InventoryRepository';
import { AppError } from '../utils/AppError';

export type OrderForAfterSale = Order & {
  items: Array<
    OrderItem & {
      variant: Pick<ProductVariant, 'id' | 'productId' | 'size'>;
    }
  >;
  events: OrderEvent[];
  payment: Payment | null;
};

export type ExchangeWithDetails = ExchangeRequest & {
  order: Pick<Order, 'id' | 'number' | 'status'>;
  orderItem: Pick<OrderItem, 'id' | 'variantId' | 'nameSnapshot' | 'size' | 'qty'>;
  user: Pick<User, 'id' | 'name' | 'phone'>;
  requestedVariant: Pick<ProductVariant, 'id' | 'productId' | 'size' | 'color'> & {
    product: Pick<Product, 'id' | 'name'>;
  };
};

export type VariantLookup = ProductVariant & {
  product: Pick<Product, 'id' | 'name' | 'draft' | 'deletedAt'>;
};

export interface AfterSaleStore {
  getSettings(): Promise<Setting>;
  findOrderForCustomer(userId: string, orderId: string): Promise<OrderForAfterSale | null>;
  findOrderById(orderId: string): Promise<OrderForAfterSale | null>;
  cancelOrderAtomic(input: {
    orderId: string;
    userId: string;
    reason: string;
    items: Array<{ variantId: string; qty: number }>;
  }): Promise<{ order: Order & { items: OrderItem[]; events: OrderEvent[] }; needsManualRefund: boolean }>;
  findVariantForExchange(variantId: string): Promise<VariantLookup | null>;
  sumActiveExchangeQty(orderItemId: string): Promise<number>;
  createExchangeRequest(input: {
    orderId: string;
    orderItemId: string;
    userId: string;
    requestedVariantId: string;
    qty: number;
    reason: string;
  }): Promise<ExchangeWithDetails>;
  listAdminExchanges(status: ExchangeStatus | undefined, skip: number, take: number): Promise<{ items: ExchangeWithDetails[]; total: number }>;
  findExchangeById(exchangeId: string): Promise<ExchangeWithDetails | null>;
  transitionExchangeAtomic(input: {
    exchangeId: string;
    expectedCurrentStatus: ExchangeStatus;
    nextStatus: ExchangeStatus;
    actorId: string;
    adminNote?: string;
    restockReturned?: boolean;
  }): Promise<ExchangeWithDetails>;
  reserveRefundAtomic(input: {
    orderId: string;
    amountPaise: number;
    reason: string;
    actorId: string;
  }): Promise<{ refund: Refund; payment: Payment; orderNumber: string }>;
  finalizeRefundSuccess(input: {
    refundId: string;
    orderId: string;
    gatewayRefundId: string;
    actorId: string;
  }): Promise<{ refund: Refund; paymentStatus: string }>;
  rollbackFailedRefund(input: {
    refundId: string;
    orderId: string;
    amountPaise: number;
    errorMessage: string;
  }): Promise<void>;
}

const ORDER_AFTER_SALE_INCLUDE = {
  items: {
    include: {
      variant: { select: { id: true, productId: true, size: true } },
    },
  },
  events: { orderBy: { createdAt: 'asc' as const } },
  payment: true,
};

const EXCHANGE_INCLUDE = {
  order: { select: { id: true, number: true, status: true } },
  orderItem: { select: { id: true, variantId: true, nameSnapshot: true, size: true, qty: true } },
  user: { select: { id: true, name: true, phone: true } },
  requestedVariant: {
    select: {
      id: true,
      productId: true,
      size: true,
      color: true,
      product: { select: { id: true, name: true } },
    },
  },
};

export class AfterSaleRepository implements AfterSaleStore {
  constructor(private readonly prisma: PrismaClient) {}

  getSettings(): Promise<Setting> {
    return this.prisma.setting.upsert({
      where: { id: 1 },
      update: {},
      create: {
        id: 1,
        deliveryFee: 0,
        freeDeliveryAbove: null,
        exchangeDays: 7,
        dailyRevenueTarget: 0,
      },
    });
  }

  findOrderForCustomer(userId: string, orderId: string): Promise<OrderForAfterSale | null> {
    return this.prisma.order.findFirst({
      where: { id: orderId, userId },
      include: ORDER_AFTER_SALE_INCLUDE,
    });
  }

  findOrderById(orderId: string): Promise<OrderForAfterSale | null> {
    return this.prisma.order.findUnique({
      where: { id: orderId },
      include: ORDER_AFTER_SALE_INCLUDE,
    });
  }

  cancelOrderAtomic(input: {
    orderId: string;
    userId: string;
    reason: string;
    items: Array<{ variantId: string; qty: number }>;
  }): Promise<{ order: Order & { items: OrderItem[]; events: OrderEvent[] }; needsManualRefund: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: {
          id: input.orderId,
          userId: input.userId,
          status: { in: ['placed', 'packed'] },
        },
        data: {
          status: 'cancelled',
          cancelReason: input.reason,
        },
      });
      if (claimed.count === 0) {
        throw new AppError(
          409,
          'INVALID_STATUS_TRANSITION',
          'Order can no longer be cancelled because it has shipped or already been cancelled'
        );
      }

      if (input.items.length > 0) {
        await releaseReservedStock(tx, input.items);
      }

      const flagged = await tx.payment.updateMany({
        where: {
          orderId: input.orderId,
          provider: 'razorpay',
          status: { in: ['paid', 'partially_refunded'] },
        },
        data: { needsManualRefund: true },
      });
      const needsManualRefund = flagged.count > 0;

      await tx.orderEvent.create({
        data: {
          orderId: input.orderId,
          status: 'cancelled',
          note: needsManualRefund
            ? `${input.reason} (refund review required)`
            : input.reason,
          actorId: input.userId,
        },
      });

      const order = await tx.order.findUniqueOrThrow({
        where: { id: input.orderId },
        include: { items: true, events: { orderBy: { createdAt: 'asc' } } },
      });
      return { order, needsManualRefund };
    });
  }

  findVariantForExchange(variantId: string): Promise<VariantLookup | null> {
    return this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: {
        product: { select: { id: true, name: true, draft: true, deletedAt: true } },
      },
    });
  }

  async sumActiveExchangeQty(orderItemId: string): Promise<number> {
    const agg = await this.prisma.exchangeRequest.aggregate({
      where: {
        orderItemId,
        status: { in: ['requested', 'approved', 'completed'] },
      },
      _sum: { qty: true },
    });
    return agg._sum.qty ?? 0;
  }

  createExchangeRequest(input: {
    orderId: string;
    orderItemId: string;
    userId: string;
    requestedVariantId: string;
    qty: number;
    reason: string;
  }): Promise<ExchangeWithDetails> {
    return this.prisma.exchangeRequest.create({
      data: {
        orderId: input.orderId,
        orderItemId: input.orderItemId,
        userId: input.userId,
        requestedVariantId: input.requestedVariantId,
        qty: input.qty,
        reason: input.reason,
        status: 'requested',
      },
      include: EXCHANGE_INCLUDE,
    });
  }

  async listAdminExchanges(
    status: ExchangeStatus | undefined,
    skip: number,
    take: number
  ): Promise<{ items: ExchangeWithDetails[]; total: number }> {
    const where: Prisma.ExchangeRequestWhereInput = status ? { status } : {};
    const [items, total] = await this.prisma.$transaction([
      this.prisma.exchangeRequest.findMany({
        where,
        include: EXCHANGE_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.exchangeRequest.count({ where }),
    ]);
    return { items, total };
  }

  findExchangeById(exchangeId: string): Promise<ExchangeWithDetails | null> {
    return this.prisma.exchangeRequest.findUnique({
      where: { id: exchangeId },
      include: EXCHANGE_INCLUDE,
    });
  }

  transitionExchangeAtomic(input: {
    exchangeId: string;
    expectedCurrentStatus: ExchangeStatus;
    nextStatus: ExchangeStatus;
    actorId: string;
    adminNote?: string;
    restockReturned?: boolean;
  }): Promise<ExchangeWithDetails> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.exchangeRequest.findUnique({
        where: { id: input.exchangeId },
        include: {
          orderItem: { select: { variantId: true } },
        },
      });
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Exchange request not found');

      const restockReturned = input.restockReturned ?? existing.restockReturned;
      const isTerminal = input.nextStatus === 'completed' || input.nextStatus === 'rejected';

      const claimed = await tx.exchangeRequest.updateMany({
        where: {
          id: input.exchangeId,
          status: input.expectedCurrentStatus,
        },
        data: {
          status: input.nextStatus,
          ...(input.adminNote !== undefined ? { adminNote: input.adminNote } : {}),
          ...(input.nextStatus === 'completed' ? { restockReturned } : {}),
          resolvedById: input.actorId,
          ...(isTerminal ? { resolvedAt: new Date() } : {}),
        },
      });
      if (claimed.count === 0) {
        throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Exchange status changed concurrently; please retry');
      }

      const replacementItem = [{ variantId: existing.requestedVariantId, qty: existing.qty }];
      if (input.nextStatus === 'approved') {
        await reserveStock(tx, replacementItem);
      } else if (input.nextStatus === 'rejected' && input.expectedCurrentStatus === 'approved') {
        await releaseReservedStock(tx, replacementItem);
      } else if (input.nextStatus === 'completed') {
        await deductReservedOnShip(tx, replacementItem, existing.orderId, input.actorId);
        if (restockReturned) {
          await tx.$executeRaw`
            UPDATE "product_variants"
            SET "stock" = "stock" + ${existing.qty},
                "updated_at" = NOW()
            WHERE "id" = ${existing.orderItem.variantId}::uuid
          `;
          await tx.stockMovement.create({
            data: {
              variantId: existing.orderItem.variantId,
              delta: existing.qty,
              reason: 'Exchange returned item restocked',
              orderId: existing.orderId,
              actorId: input.actorId,
            },
          });
        }
      }

      return tx.exchangeRequest.findUniqueOrThrow({
        where: { id: input.exchangeId },
        include: EXCHANGE_INCLUDE,
      });
    });
  }

  async reserveRefundAtomic(input: {
    orderId: string;
    amountPaise: number;
    reason: string;
    actorId: string;
  }): Promise<{ refund: Refund; payment: Payment; orderNumber: string }> {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: input.orderId },
        include: { payment: true },
      });
      if (!order || !order.payment) {
        throw new AppError(404, 'NOT_FOUND', 'Order not found');
      }
      if (order.payment.provider !== 'razorpay') {
        throw new AppError(400, 'VALIDATION_ERROR', 'Only paid online orders can be refunded via gateway');
      }
      if (order.payment.status !== 'paid' && order.payment.status !== 'partially_refunded') {
        throw new AppError(400, 'VALIDATION_ERROR', 'Order payment is not eligible for refund');
      }

      // Atomic conditional update guarantees concurrent admins can NEVER over-refund
      const updated = await tx.$executeRaw`
        UPDATE "payments"
        SET "refunded_amount" = "refunded_amount" + ${input.amountPaise},
            "updated_at" = NOW()
        WHERE "id" = ${order.payment.id}::uuid
          AND "status" IN ('paid', 'partially_refunded')
          AND ("amount" - "refunded_amount") >= ${input.amountPaise}
      `;
      if (updated === 0) {
        const fresh = await tx.payment.findUniqueOrThrow({ where: { id: order.payment.id } });
        const remainingRupees = Math.max(0, fresh.amount - fresh.refundedAmount) / 100;
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Refund exceeds remaining refundable balance (Rs. ${remainingRupees.toFixed(2)})`
        );
      }

      const refund = await tx.refund.create({
        data: {
          orderId: order.id,
          paymentId: order.payment.id,
          amount: input.amountPaise,
          reason: input.reason,
          status: 'pending',
          actorId: input.actorId,
        },
      });

      const payment = await tx.payment.findUniqueOrThrow({ where: { id: order.payment.id } });
      return { refund, payment, orderNumber: order.number };
    });
  }

  async finalizeRefundSuccess(input: {
    refundId: string;
    orderId: string;
    gatewayRefundId: string;
    actorId: string;
  }): Promise<{ refund: Refund; paymentStatus: string }> {
    return this.prisma.$transaction(async (tx) => {
      const refund = await tx.refund.update({
        where: { id: input.refundId },
        data: {
          status: 'processed',
          gatewayRefundId: input.gatewayRefundId,
          processedAt: new Date(),
        },
      });

      const payment = await tx.payment.findUniqueOrThrow({ where: { id: refund.paymentId } });
      const nextStatus = payment.refundedAmount >= payment.amount ? 'refunded' : 'partially_refunded';

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: nextStatus,
          needsManualRefund: false,
        },
      });

      const order = await tx.order.update({
        where: { id: input.orderId },
        data: { paymentStatus: nextStatus },
        select: { status: true },
      });

      await tx.orderEvent.create({
        data: {
          orderId: input.orderId,
          status: order.status,
          note: `Refund processed (${input.gatewayRefundId}): Rs. ${(refund.amount / 100).toFixed(2)}`,
          actorId: input.actorId,
        },
      });

      return { refund, paymentStatus: nextStatus };
    });
  }

  async rollbackFailedRefund(input: {
    refundId: string;
    orderId: string;
    amountPaise: number;
    errorMessage: string;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        UPDATE "payments"
        SET "refunded_amount" = GREATEST(0, "refunded_amount" - ${input.amountPaise}),
            "updated_at" = NOW()
        WHERE "order_id" = ${input.orderId}::uuid
      `;
      await tx.refund.update({
        where: { id: input.refundId },
        data: {
          status: 'failed',
          errorMessage: input.errorMessage.slice(0, 300),
        },
      });
    });
  }
}
