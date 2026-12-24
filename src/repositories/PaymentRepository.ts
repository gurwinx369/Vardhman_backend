import type {
  Order,
  OrderEvent,
  OrderItem,
  Payment,
  PaymentStatus,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { releaseReservedStock, reserveStock } from './InventoryRepository';
import { AppError } from '../utils/AppError';

export type OrderWithPaymentAndItems = Order & {
  payment: Payment | null;
  items: OrderItem[];
  events: OrderEvent[];
};

export type CaptureOutcome =
  | { kind: 'captured'; order: OrderWithPaymentAndItems }
  | { kind: 'already_paid'; order: OrderWithPaymentAndItems }
  | { kind: 'late_restored'; order: OrderWithPaymentAndItems }
  | { kind: 'late_out_of_stock'; order: OrderWithPaymentAndItems }
  | { kind: 'amount_mismatch'; expectedPaise: number; receivedPaise: number; orderId: string }
  | { kind: 'not_found' };

export interface PaymentStore {
  setGatewayOrderId(orderId: string, gatewayOrderId: string): Promise<Payment>;
  findOrderWithPaymentForUser(userId: string, orderId: string): Promise<OrderWithPaymentAndItems | null>;
  findOrderByGatewayOrderId(gatewayOrderId: string): Promise<OrderWithPaymentAndItems | null>;
  findOrderByGatewayPaymentId(gatewayPaymentId: string): Promise<OrderWithPaymentAndItems | null>;
  claimWebhookEvent(input: {
    provider: string;
    eventId: string;
    eventType: string;
    gatewayOrderId?: string;
    gatewayPaymentId?: string;
    payload: Prisma.InputJsonValue;
  }): Promise<{ claimed: true; id: string } | { claimed: false }>;
  updateWebhookEventStatus(id: string, status: 'processed' | 'ignored' | 'failed', errorMessage?: string): Promise<void>;
  capturePaymentAtomic(input: {
    orderId: string;
    gatewayPaymentId: string;
    amountPaise: number;
    actorId: string | null;
    source: string;
  }): Promise<CaptureOutcome>;
  markLatePaymentRefunded(input: {
    orderId: string;
    refundedAmountPaise: number;
    refundId: string;
  }): Promise<void>;
  failPaymentAtomic(input: {
    orderId: string;
    errorCode?: string | null;
    errorDescription?: string | null;
  }): Promise<'failed' | 'ignored'>;
  applyRefundProcessedAtomic(input: {
    gatewayPaymentId: string;
    refundAmountPaise: number;
  }): Promise<'applied' | 'ignored'>;
  findExpiredUnpaidOrderIds(cutoff: Date, limit: number): Promise<string[]>;
  expireOrderPaymentAtomic(orderId: string): Promise<boolean>;
}

const ORDER_DETAIL_INCLUDE = {
  payment: true,
  items: true,
  events: { orderBy: { createdAt: 'asc' as const } },
};

export class PaymentRepository implements PaymentStore {
  constructor(private readonly prisma: PrismaClient) {}

  setGatewayOrderId(orderId: string, gatewayOrderId: string): Promise<Payment> {
    return this.prisma.payment.update({
      where: { orderId },
      data: { gatewayOrderId },
    });
  }

  findOrderWithPaymentForUser(
    userId: string,
    orderId: string
  ): Promise<OrderWithPaymentAndItems | null> {
    return this.prisma.order.findFirst({
      where: { id: orderId, userId },
      include: ORDER_DETAIL_INCLUDE,
    });
  }

  async findOrderByGatewayOrderId(gatewayOrderId: string): Promise<OrderWithPaymentAndItems | null> {
    const payment = await this.prisma.payment.findUnique({
      where: { gatewayOrderId },
      select: { orderId: true },
    });
    if (!payment) return null;
    return this.prisma.order.findUnique({
      where: { id: payment.orderId },
      include: ORDER_DETAIL_INCLUDE,
    });
  }

  async findOrderByGatewayPaymentId(gatewayPaymentId: string): Promise<OrderWithPaymentAndItems | null> {
    const payment = await this.prisma.payment.findUnique({
      where: { gatewayPaymentId },
      select: { orderId: true },
    });
    if (!payment) return null;
    return this.prisma.order.findUnique({
      where: { id: payment.orderId },
      include: ORDER_DETAIL_INCLUDE,
    });
  }

  async claimWebhookEvent(input: {
    provider: string;
    eventId: string;
    eventType: string;
    gatewayOrderId?: string;
    gatewayPaymentId?: string;
    payload: Prisma.InputJsonValue;
  }): Promise<{ claimed: true; id: string } | { claimed: false }> {
    try {
      const created = await this.prisma.paymentWebhookEvent.create({
        data: {
          provider: input.provider,
          eventId: input.eventId,
          eventType: input.eventType,
          gatewayOrderId: input.gatewayOrderId ?? null,
          gatewayPaymentId: input.gatewayPaymentId ?? null,
          payload: input.payload,
          status: 'processed',
        },
        select: { id: true },
      });
      return { claimed: true, id: created.id };
    } catch (err) {
      const prismaErr = err as { code?: string };
      if (prismaErr?.code === 'P2002') {
        return { claimed: false };
      }
      throw err;
    }
  }

  async updateWebhookEventStatus(
    id: string,
    status: 'processed' | 'ignored' | 'failed',
    errorMessage?: string
  ): Promise<void> {
    await this.prisma.paymentWebhookEvent.update({
      where: { id },
      data: {
        status,
        errorMessage: errorMessage ?? null,
      },
    });
  }

  async capturePaymentAtomic(input: {
    orderId: string;
    gatewayPaymentId: string;
    amountPaise: number;
    actorId: string | null;
    source: string;
  }): Promise<CaptureOutcome> {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: input.orderId },
        include: ORDER_DETAIL_INCLUDE,
      });
      if (!order || !order.payment) {
        return { kind: 'not_found' };
      }

      if (order.payment.status === 'paid' || order.payment.status === 'refunded' || order.payment.status === 'partially_refunded') {
        return { kind: 'already_paid', order };
      }

      if (input.amountPaise !== order.payment.amount) {
        return {
          kind: 'amount_mismatch',
          expectedPaise: order.payment.amount,
          receivedPaise: input.amountPaise,
          orderId: order.id,
        };
      }

      const now = new Date();

      // Case 1: Late payment on an order already cancelled by timeout worker
      if (order.status === 'cancelled' && order.payment.expiredAt !== null) {
        try {
          await reserveStock(
            tx,
            order.items.map((it) => ({ variantId: it.variantId, qty: it.qty }))
          );

          await tx.payment.update({
            where: { orderId: order.id },
            data: {
              status: 'paid',
              gatewayPaymentId: input.gatewayPaymentId,
              capturedAt: now,
              needsManualRefund: false,
            },
          });

          await tx.order.update({
            where: { id: order.id },
            data: {
              status: 'placed',
              paymentStatus: 'paid',
              cancelReason: null,
            },
          });

          await tx.orderEvent.create({
            data: {
              orderId: order.id,
              status: 'placed',
              note: 'Late payment captured; order restored and stock re-reserved',
              actorId: input.actorId,
            },
          });

          const restored = await tx.order.findUniqueOrThrow({
            where: { id: order.id },
            include: ORDER_DETAIL_INCLUDE,
          });
          return { kind: 'late_restored', order: restored };
        } catch (err) {
          if (err instanceof AppError && err.code === 'OUT_OF_STOCK') {
            await tx.payment.update({
              where: { orderId: order.id },
              data: {
                status: 'paid',
                gatewayPaymentId: input.gatewayPaymentId,
                capturedAt: now,
                needsManualRefund: true,
              },
            });
            await tx.order.update({
              where: { id: order.id },
              data: { paymentStatus: 'paid' },
            });
            await tx.orderEvent.create({
              data: {
                orderId: order.id,
                status: 'cancelled',
                note: 'Late payment captured after stock sold out; refund required',
                actorId: input.actorId,
              },
            });
            const updated = await tx.order.findUniqueOrThrow({
              where: { id: order.id },
              include: ORDER_DETAIL_INCLUDE,
            });
            return { kind: 'late_out_of_stock', order: updated };
          }
          throw err;
        }
      }

      // Case 2: Normal capture on non-cancelled order (use conditional update to prevent double-capture)
      const claimed = await tx.payment.updateMany({
        where: {
          orderId: order.id,
          status: { in: ['pending', 'failed'] },
        },
        data: {
          status: 'paid',
          gatewayPaymentId: input.gatewayPaymentId,
          capturedAt: now,
        },
      });
      if (claimed.count === 0) {
        const fresh = await tx.order.findUniqueOrThrow({
          where: { id: order.id },
          include: ORDER_DETAIL_INCLUDE,
        });
        return { kind: 'already_paid', order: fresh };
      }

      await tx.order.update({
        where: { id: order.id },
        data: { paymentStatus: 'paid' },
      });

      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          status: order.status,
          note: `Payment captured (${input.source})`,
          actorId: input.actorId,
        },
      });

      const updated = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: ORDER_DETAIL_INCLUDE,
      });
      return { kind: 'captured', order: updated };
    });
  }

  async markLatePaymentRefunded(input: {
    orderId: string;
    refundedAmountPaise: number;
    refundId: string;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { orderId: input.orderId },
        data: {
          status: 'refunded',
          refundedAmount: input.refundedAmountPaise,
          needsManualRefund: false,
        },
      });
      await tx.order.update({
        where: { id: input.orderId },
        data: { paymentStatus: 'refunded' },
      });
      await tx.orderEvent.create({
        data: {
          orderId: input.orderId,
          status: 'cancelled',
          note: `Late payment auto-refunded (${input.refundId})`,
          actorId: null,
        },
      });
    });
  }

  async failPaymentAtomic(input: {
    orderId: string;
    errorCode?: string | null;
    errorDescription?: string | null;
  }): Promise<'failed' | 'ignored'> {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.payment.updateMany({
        where: { orderId: input.orderId, status: 'pending' },
        data: {
          status: 'failed',
          errorCode: input.errorCode ?? null,
          errorDescription: input.errorDescription ?? null,
          failedAt: new Date(),
        },
      });
      if (claimed.count === 0) return 'ignored';

      const order = await tx.order.findUniqueOrThrow({
        where: { id: input.orderId },
        select: { status: true },
      });
      await tx.orderEvent.create({
        data: {
          orderId: input.orderId,
          status: order.status,
          note: `Payment failed${input.errorCode ? ` (${input.errorCode})` : ''}`,
          actorId: null,
        },
      });
      return 'failed';
    });
  }

  async applyRefundProcessedAtomic(input: {
    gatewayPaymentId: string;
    refundAmountPaise: number;
  }): Promise<'applied' | 'ignored'> {
    return this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { gatewayPaymentId: input.gatewayPaymentId },
      });
      if (!payment) return 'ignored';

      const nextRefunded = Math.min(payment.amount, payment.refundedAmount + input.refundAmountPaise);
      const nextStatus: PaymentStatus =
        nextRefunded >= payment.amount ? 'refunded' : 'partially_refunded';

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          refundedAmount: nextRefunded,
          status: nextStatus,
          needsManualRefund: false,
        },
      });
      await tx.order.update({
        where: { id: payment.orderId },
        data: { paymentStatus: nextStatus },
      });
      return 'applied';
    });
  }

  async findExpiredUnpaidOrderIds(cutoff: Date, limit: number): Promise<string[]> {
    const rows = await this.prisma.payment.findMany({
      where: {
        provider: 'razorpay',
        status: { in: ['pending', 'failed'] },
        createdAt: { lte: cutoff },
        order: {
          status: 'placed',
          paymentStatus: 'pending',
        },
      },
      select: { orderId: true },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    return rows.map((r) => r.orderId);
  }

  async expireOrderPaymentAtomic(orderId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: {
          id: orderId,
          status: 'placed',
          paymentStatus: 'pending',
        },
        data: {
          status: 'cancelled',
          cancelReason: 'Payment timed out',
        },
      });
      if (claimed.count === 0) return false;

      await tx.payment.updateMany({
        where: { orderId, status: { in: ['pending', 'failed'] } },
        data: {
          status: 'failed',
          expiredAt: new Date(),
        },
      });

      const items = await tx.orderItem.findMany({
        where: { orderId },
        select: { variantId: true, qty: true },
      });
      if (items.length > 0) {
        await releaseReservedStock(tx, items);
      }

      await tx.orderEvent.create({
        data: {
          orderId,
          status: 'cancelled',
          note: 'Auto-cancelled: payment timed out',
          actorId: null,
        },
      });

      return true;
    });
  }
}
