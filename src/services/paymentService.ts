import { createHash } from 'crypto';
import type { Prisma } from '@prisma/client';
import type { Logger } from 'pino';
import { Sentry } from '../instrument';
import type { OrderWithPaymentAndItems, PaymentStore } from '../repositories/PaymentRepository';
import type { PaymentGatewayProvider } from './paymentGateway';
import type { EventNotifier } from './notificationService';
import { razorpayWebhookSchema, type VerifyPaymentInput } from '../validators/payment.schema';
import { AppError } from '../utils/AppError';
import { paiseToRupees } from '../utils/money';

export interface CheckoutPaymentDto {
  provider: 'razorpay';
  gatewayOrderId: string;
  amount: number;
  currency: string;
  keyId: string;
}

export interface VerifyPaymentResultDto {
  id: string;
  number: string;
  status: string;
  paymentStatus: string;
  total: number;
}

export interface WebhookResultDto {
  received: true;
  duplicate: boolean;
  action?: string;
}

export interface PaymentServiceOptions {
  timeoutMs: number;
}

function toVerifyResult(order: OrderWithPaymentAndItems): VerifyPaymentResultDto {
  return {
    id: order.id,
    number: order.number,
    status: order.status === 'out_for_delivery' ? 'out-for-delivery' : order.status,
    paymentStatus: order.paymentStatus,
    total: paiseToRupees(order.total),
  };
}

export class PaymentService {
  private sweepInProgress = false;

  constructor(
    private readonly paymentStore: PaymentStore,
    private readonly gateway: PaymentGatewayProvider,
    private readonly logger: Logger,
    private readonly options: PaymentServiceOptions = { timeoutMs: 15 * 60 * 1000 },
    private readonly notifier?: Pick<EventNotifier, 'notifyNewOrder'>
  ) {}

  private async notifyPaidOrderIfNeeded(
    outcome: { kind: string; order?: OrderWithPaymentAndItems }
  ): Promise<void> {
    if (!this.notifier || !outcome.order) return;
    if (outcome.kind !== 'captured' && outcome.kind !== 'late_restored') return;
    await this.notifier.notifyNewOrder(outcome.order.id).catch((err) => {
      Sentry.captureException(err, {
        extra: { orderId: outcome.order!.id, hook: 'notifyNewOrder', kind: outcome.kind },
      });
    });
  }

  async createGatewayOrderForOrder(params: {
    orderId: string;
    orderNumber: string;
    amountPaise: number;
    existingGatewayOrderId?: string | null;
  }): Promise<CheckoutPaymentDto> {
    if (params.existingGatewayOrderId) {
      return {
        provider: this.gateway.name,
        gatewayOrderId: params.existingGatewayOrderId,
        amount: paiseToRupees(params.amountPaise),
        currency: 'INR',
        keyId: this.gateway.keyId,
      };
    }

    const created = await this.gateway.createOrder({
      amountPaise: params.amountPaise,
      currency: 'INR',
      receipt: params.orderNumber,
      notes: { orderId: params.orderId, orderNumber: params.orderNumber },
    });

    await this.paymentStore.setGatewayOrderId(params.orderId, created.gatewayOrderId);

    return {
      provider: this.gateway.name,
      gatewayOrderId: created.gatewayOrderId,
      amount: paiseToRupees(created.amountPaise),
      currency: created.currency,
      keyId: this.gateway.keyId,
    };
  }

  async verifyPayment(userId: string, input: VerifyPaymentInput): Promise<VerifyPaymentResultDto> {
    const order = await this.paymentStore.findOrderWithPaymentForUser(userId, input.orderId);
    if (!order || !order.payment) {
      throw new AppError(404, 'NOT_FOUND', 'Order not found');
    }

    if (order.payment.provider !== 'razorpay') {
      throw new AppError(400, 'VALIDATION_ERROR', 'COD orders do not require online payment verification');
    }

    if (!order.payment.gatewayOrderId || order.payment.gatewayOrderId !== input.razorpayOrderId) {
      throw new AppError(400, 'PAYMENT_VERIFICATION_FAILED', 'Payment order ID does not match');
    }

    const valid = this.gateway.verifyCheckoutSignature({
      gatewayOrderId: input.razorpayOrderId,
      gatewayPaymentId: input.razorpayPaymentId,
      signature: input.razorpaySignature,
    });
    if (!valid) {
      throw new AppError(400, 'PAYMENT_VERIFICATION_FAILED', 'Invalid payment signature');
    }

    const outcome = await this.paymentStore.capturePaymentAtomic({
      orderId: order.id,
      gatewayPaymentId: input.razorpayPaymentId,
      amountPaise: order.payment.amount,
      actorId: userId,
      source: 'verify',
    });

    if (outcome.kind === 'not_found') {
      throw new AppError(404, 'NOT_FOUND', 'Order not found');
    }
    if (outcome.kind === 'amount_mismatch') {
      Sentry.captureMessage('Payment amount mismatch during verify', {
        level: 'error',
        extra: { orderId: outcome.orderId },
      });
      throw new AppError(400, 'PAYMENT_VERIFICATION_FAILED', 'Payment amount mismatch');
    }
    if (outcome.kind === 'late_out_of_stock') {
      await this.tryAutoRefundLatePayment(outcome.order, input.razorpayPaymentId);
    } else {
      await this.notifyPaidOrderIfNeeded(outcome);
    }

    return toVerifyResult(outcome.order);
  }

  async handleWebhook(
    rawBody: Buffer,
    signature: string | undefined,
    headerEventId: string | undefined
  ): Promise<WebhookResultDto> {
    if (!signature || !this.gateway.verifyWebhookSignature(rawBody, signature)) {
      throw new AppError(400, 'PAYMENT_VERIFICATION_FAILED', 'Invalid webhook signature');
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new AppError(400, 'VALIDATION_ERROR', 'Malformed webhook JSON payload');
    }

    const validated = razorpayWebhookSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Invalid webhook payload structure',
        validated.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }))
      );
    }

    const body = validated.data;
    const eventId =
      headerEventId?.trim().slice(0, 128) ||
      createHash('sha256').update(rawBody).digest('hex');

    const gatewayOrderId =
      body.payload.payment?.entity.order_id ?? body.payload.order?.entity.id;
    const gatewayPaymentId =
      body.payload.payment?.entity.id ?? body.payload.refund?.entity.payment_id;

    const claim = await this.paymentStore.claimWebhookEvent({
      provider: this.gateway.name,
      eventId,
      eventType: body.event,
      gatewayOrderId,
      gatewayPaymentId,
      payload: parsedJson as Prisma.InputJsonValue,
    });

    if (!claim.claimed) {
      return { received: true, duplicate: true };
    }

    try {
      const action = await this.processWebhookEvent(claim.id, body);
      return { received: true, duplicate: false, action };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Webhook processing error';
      await this.paymentStore.updateWebhookEventStatus(claim.id, 'failed', msg);
      Sentry.captureException(err, { extra: { eventId, eventType: body.event } });
      throw err;
    }
  }

  private async processWebhookEvent(
    webhookRecordId: string,
    body: ReturnType<typeof razorpayWebhookSchema.parse>
  ): Promise<string> {
    if (body.event === 'payment.captured' || body.event === 'order.paid') {
      const paymentEntity = body.payload.payment?.entity;
      const orderEntity = body.payload.order?.entity;
      const gatewayOrderId = paymentEntity?.order_id ?? orderEntity?.id;
      const gatewayPaymentId = paymentEntity?.id;
      const receivedAmountPaise = paymentEntity?.amount ?? orderEntity?.amount_paid ?? orderEntity?.amount;

      if (!gatewayOrderId || !gatewayPaymentId || receivedAmountPaise === undefined) {
        await this.paymentStore.updateWebhookEventStatus(webhookRecordId, 'ignored', 'Missing payment/order fields');
        return 'ignored';
      }

      const order = await this.paymentStore.findOrderByGatewayOrderId(gatewayOrderId);
      if (!order) {
        await this.paymentStore.updateWebhookEventStatus(webhookRecordId, 'ignored', 'Unknown gatewayOrderId');
        return 'ignored';
      }

      const outcome = await this.paymentStore.capturePaymentAtomic({
        orderId: order.id,
        gatewayPaymentId,
        amountPaise: receivedAmountPaise,
        actorId: null,
        source: `webhook:${body.event}`,
      });

      if (outcome.kind === 'amount_mismatch') {
        const msg = `Amount mismatch: expected ${outcome.expectedPaise}p, got ${outcome.receivedPaise}p`;
        await this.paymentStore.updateWebhookEventStatus(webhookRecordId, 'failed', msg);
        Sentry.captureMessage(msg, { level: 'error', extra: { orderId: outcome.orderId, gatewayOrderId } });
        this.logger.error({ orderId: outcome.orderId, expected: outcome.expectedPaise, received: outcome.receivedPaise }, 'Webhook payment amount mismatch');
        return 'amount_mismatch';
      }

      if (outcome.kind === 'late_out_of_stock') {
        await this.tryAutoRefundLatePayment(outcome.order, gatewayPaymentId);
      } else {
        await this.notifyPaidOrderIfNeeded(outcome);
      }

      return outcome.kind;
    }

    if (body.event === 'payment.failed') {
      const paymentEntity = body.payload.payment?.entity;
      const gatewayOrderId = paymentEntity?.order_id;
      if (!gatewayOrderId) {
        await this.paymentStore.updateWebhookEventStatus(webhookRecordId, 'ignored', 'Missing order_id');
        return 'ignored';
      }
      const order = await this.paymentStore.findOrderByGatewayOrderId(gatewayOrderId);
      if (!order) {
        await this.paymentStore.updateWebhookEventStatus(webhookRecordId, 'ignored', 'Unknown gatewayOrderId');
        return 'ignored';
      }
      const result = await this.paymentStore.failPaymentAtomic({
        orderId: order.id,
        errorCode: paymentEntity.error_code,
        errorDescription: paymentEntity.error_description,
      });
      if (result === 'ignored') {
        await this.paymentStore.updateWebhookEventStatus(webhookRecordId, 'ignored', 'Payment not in pending state');
      }
      return result;
    }

    if (body.event === 'refund.processed') {
      const refundEntity = body.payload.refund?.entity;
      if (!refundEntity) {
        await this.paymentStore.updateWebhookEventStatus(webhookRecordId, 'ignored', 'Missing refund entity');
        return 'ignored';
      }
      const result = await this.paymentStore.applyRefundProcessedAtomic({
        gatewayPaymentId: refundEntity.payment_id,
        refundAmountPaise: refundEntity.amount,
      });
      if (result === 'ignored') {
        await this.paymentStore.updateWebhookEventStatus(webhookRecordId, 'ignored', 'Unknown gatewayPaymentId');
      }
      return result;
    }

    await this.paymentStore.updateWebhookEventStatus(webhookRecordId, 'ignored', `Unhandled event: ${body.event}`);
    return 'ignored';
  }

  private async tryAutoRefundLatePayment(
    order: OrderWithPaymentAndItems,
    gatewayPaymentId: string
  ): Promise<void> {
    if (!this.gateway.supportsAutoRefund) {
      Sentry.captureMessage('Late payment captured after stock sold out; manual refund required', {
        level: 'warning',
        extra: { orderId: order.id, orderNumber: order.number },
      });
      this.logger.warn({ orderId: order.id }, 'Late payment requires manual refund (auto-refund disabled)');
      return;
    }

    try {
      const refund = await this.gateway.initiateRefund({
        gatewayPaymentId,
        amountPaise: order.total,
        notes: { orderId: order.id, reason: 'late_payment_out_of_stock' },
      });
      await this.paymentStore.markLatePaymentRefunded({
        orderId: order.id,
        refundedAmountPaise: order.total,
        refundId: refund.refundId,
      });
      this.logger.info({ orderId: order.id, refundId: refund.refundId }, 'Auto-refunded late payment');
    } catch (err) {
      Sentry.captureException(err, {
        extra: { orderId: order.id, reason: 'late_payment_auto_refund_failed' },
      });
      this.logger.error({ orderId: order.id }, 'Auto-refund failed; needsManualRefund remains true');
    }
  }

  async expireStalePayments(now: Date = new Date(), batchSize = 50): Promise<number> {
    if (this.sweepInProgress) {
      return 0;
    }
    this.sweepInProgress = true;
    try {
      const cutoff = new Date(now.getTime() - this.options.timeoutMs);
      const orderIds = await this.paymentStore.findExpiredUnpaidOrderIds(cutoff, batchSize);
      let expiredCount = 0;
      for (const orderId of orderIds) {
        const expired = await this.paymentStore.expireOrderPaymentAtomic(orderId);
        if (expired) expiredCount++;
      }
      if (expiredCount > 0) {
        this.logger.info({ expiredCount }, 'Expired unpaid online orders and released reserved stock');
      }
      return expiredCount;
    } finally {
      this.sweepInProgress = false;
    }
  }
}
