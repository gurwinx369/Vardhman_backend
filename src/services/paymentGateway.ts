import { createHmac, randomBytes } from 'crypto';
import type { Logger } from 'pino';
import { safeEqualHex } from '../utils/crypto';
import { AppError } from '../utils/AppError';

export interface GatewayCreateOrderInput {
  amountPaise: number;
  currency: 'INR';
  receipt: string;
  notes?: Record<string, string>;
}

export interface GatewayCreateOrderResult {
  gatewayOrderId: string;
  amountPaise: number;
  currency: string;
}

export interface GatewayRefundInput {
  gatewayPaymentId: string;
  amountPaise: number;
  notes?: Record<string, string>;
}

export interface GatewayRefundResult {
  refundId: string;
  status: string;
}

export interface PaymentGatewayProvider {
  readonly name: 'razorpay';
  readonly keyId: string;
  readonly supportsAutoRefund: boolean;
  createOrder(input: GatewayCreateOrderInput): Promise<GatewayCreateOrderResult>;
  verifyCheckoutSignature(params: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    signature: string;
  }): boolean;
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
  initiateRefund(input: GatewayRefundInput): Promise<GatewayRefundResult>;
}

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';
const REQUEST_TIMEOUT_MS = 10_000;

export function computeCheckoutSignature(
  gatewayOrderId: string,
  gatewayPaymentId: string,
  secret: string
): string {
  return createHmac('sha256', secret)
    .update(`${gatewayOrderId}|${gatewayPaymentId}`)
    .digest('hex');
}

export function computeWebhookSignature(rawBody: Buffer, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

export class RazorpayPaymentProvider implements PaymentGatewayProvider {
  readonly name = 'razorpay' as const;
  readonly supportsAutoRefund = true;

  constructor(
    public readonly keyId: string,
    private readonly keySecret: string,
    private readonly webhookSecret: string
  ) {
    if (!keyId || !keySecret || !webhookSecret) {
      throw new Error('Razorpay credentials (keyId, keySecret, webhookSecret) are required');
    }
  }

  private authHeader(): string {
    const token = Buffer.from(`${this.keyId}:${this.keySecret}`, 'utf8').toString('base64');
    return `Basic ${token}`;
  }

  async createOrder(input: GatewayCreateOrderInput): Promise<GatewayCreateOrderResult> {
    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Payment amount must be a positive integer (paise)');
    }

    const res = await fetch(`${RAZORPAY_API_BASE}/orders`, {
      method: 'POST',
      headers: {
        Authorization: this.authHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amountPaise,
        currency: input.currency,
        receipt: input.receipt.slice(0, 40),
        notes: input.notes ?? {},
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as {
        error?: { code?: string; description?: string };
      } | null;
      const desc = errBody?.error?.description ?? `Razorpay order creation failed (${res.status})`;
      throw new AppError(502 as never, 'INTERNAL_ERROR', desc, [], true);
    }

    const data = (await res.json()) as { id: string; amount: number; currency: string };
    return {
      gatewayOrderId: data.id,
      amountPaise: data.amount,
      currency: data.currency,
    };
  }

  verifyCheckoutSignature(params: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    signature: string;
  }): boolean {
    if (!params.gatewayOrderId || !params.gatewayPaymentId || !params.signature) {
      return false;
    }
    const expected = computeCheckoutSignature(
      params.gatewayOrderId,
      params.gatewayPaymentId,
      this.keySecret
    );
    return safeEqualHex(expected, params.signature.trim());
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    if (!rawBody || rawBody.length === 0 || !signature) {
      return false;
    }
    const expected = computeWebhookSignature(rawBody, this.webhookSecret);
    return safeEqualHex(expected, signature.trim());
  }

  async initiateRefund(input: GatewayRefundInput): Promise<GatewayRefundResult> {
    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Refund amount must be a positive integer (paise)');
    }

    const res = await fetch(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(input.gatewayPaymentId)}/refund`, {
      method: 'POST',
      headers: {
        Authorization: this.authHeader(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amountPaise,
        notes: input.notes ?? {},
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as {
        error?: { description?: string };
      } | null;
      throw new Error(errBody?.error?.description ?? `Razorpay refund failed (${res.status})`);
    }

    const data = (await res.json()) as { id: string; status: string };
    return {
      refundId: data.id,
      status: data.status,
    };
  }
}

export const DEV_KEY_ID = 'rzp_test_dev_local';
export const DEV_KEY_SECRET = 'dev_only_razorpay_key_secret_not_for_prod';
export const DEV_WEBHOOK_SECRET = 'dev_only_razorpay_webhook_secret_not_for_prod';

/**
 * Local development / automated test provider when RAZORPAY_* keys are not set.
 * Fails closed if instantiated in production.
 */
export class DevPaymentProvider implements PaymentGatewayProvider {
  readonly name = 'razorpay' as const;
  readonly keyId: string;
  readonly supportsAutoRefund = false;
  private readonly keySecret: string;
  private readonly webhookSecret: string;

  constructor(
    logger: Logger,
    isProduction: boolean,
    overrides?: { keyId?: string; keySecret?: string; webhookSecret?: string }
  ) {
    if (isProduction) {
      throw new Error('RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET are required in production');
    }
    this.keyId = overrides?.keyId || DEV_KEY_ID;
    this.keySecret = overrides?.keySecret || DEV_KEY_SECRET;
    this.webhookSecret = overrides?.webhookSecret || DEV_WEBHOOK_SECRET;
    logger.warn('RAZORPAY_* keys not configured — using DevPaymentProvider (non-production only)');
  }

  async createOrder(input: GatewayCreateOrderInput): Promise<GatewayCreateOrderResult> {
    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Payment amount must be a positive integer (paise)');
    }
    return {
      gatewayOrderId: `order_dev_${randomBytes(8).toString('hex')}`,
      amountPaise: input.amountPaise,
      currency: input.currency,
    };
  }

  verifyCheckoutSignature(params: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    signature: string;
  }): boolean {
    if (!params.gatewayOrderId || !params.gatewayPaymentId || !params.signature) {
      return false;
    }
    const expected = computeCheckoutSignature(
      params.gatewayOrderId,
      params.gatewayPaymentId,
      this.keySecret
    );
    return safeEqualHex(expected, params.signature.trim());
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    if (!rawBody || rawBody.length === 0 || !signature) {
      return false;
    }
    const expected = computeWebhookSignature(rawBody, this.webhookSecret);
    return safeEqualHex(expected, signature.trim());
  }

  async initiateRefund(): Promise<GatewayRefundResult> {
    throw new Error('Auto-refund is disabled in DevPaymentProvider');
  }
}
