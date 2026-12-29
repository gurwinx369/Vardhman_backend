import type { Logger } from 'pino';
import type { OtpSender } from './senders';
import {
  maskPhone,
  type NotificationMessageSender,
  type OutboundSendInput,
} from './notificationSender';

const TEXTBEE_SEND_SMS_URL = 'https://api.textbee.dev/api/v1/gateway/send-sms';
const REQUEST_TIMEOUT_MS = 10_000;

function formatIstDateTime(raw: unknown): string {
  if (!raw) return '';
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) return String(raw);
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(d) + ' IST'
  );
}

function formatOrderSmsMessage(template: string, payload: Record<string, unknown>): string {
  const orderNumber = String(payload.orderNumber ?? 'your order');
  const status = String(payload.status ?? 'updated');
  const total = payload.total !== undefined ? ` (Rs. ${payload.total})` : '';

  switch (template) {
    case 'order_placed':
      return `Vardhman Uniforms: Order ${orderNumber}${total} confirmed. Thank you for shopping with us.`;
    case 'order_accepted': {
      const when = formatIstDateTime(payload.deliveryDateTime);
      const phone = payload.adminContactPhone ? ` Contact: ${payload.adminContactPhone}.` : '';
      return `Vardhman Uniforms: Order ${orderNumber} accepted.${when ? ` Delivery: ${when}.` : ''}${phone}`;
    }
    case 'order_rejected': {
      const reason = payload.reason ? ` Reason: ${String(payload.reason)}.` : '';
      return `Vardhman Uniforms: Order ${orderNumber} was rejected.${reason}`;
    }
    case 'order_shipped':
      return `Vardhman Uniforms: Order ${orderNumber} has been shipped.`;
    case 'order_out_for_delivery':
      return `Vardhman Uniforms: Order ${orderNumber} is out for delivery.`;
    case 'order_delivered':
      return `Vardhman Uniforms: Order ${orderNumber} has been delivered.`;
    case 'order_cancelled':
      return `Vardhman Uniforms: Order ${orderNumber} has been cancelled.`;
    default:
      return `Vardhman Uniforms: Update for order ${orderNumber} — status: ${status}.`;
  }
}

/**
 * Zero-dependency TextBee (textbee.dev) SMS sender for pipeline testing.
 * Replace with a DLT-registered Indian SMS provider (MSG91/2Factor/Fast2SMS) for production.
 */
export class TextBeeSmsSender implements OtpSender, NotificationMessageSender {
  constructor(
    private readonly apiKey: string,
    private readonly logger: Logger,
    private readonly deviceId?: string
  ) {
    if (!apiKey) {
      throw new Error('SMS_API_KEY (TextBee) is required');
    }
  }

  async sendRawSms(phone: string, message: string): Promise<{ smsBatchId?: string }> {
    const body: Record<string, unknown> = {
      recipients: [phone],
      message,
      ...(this.deviceId ? { deviceId: this.deviceId } : {}),
    };

    const res = await fetch(TEXTBEE_SEND_SMS_URL, {
      method: 'POST',
      headers: {
        'x-api-key': this.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
      const msg = errBody?.message ?? errBody?.error ?? `TextBee SMS failed (${res.status})`;
      throw new Error(msg);
    }

    const json = (await res.json().catch(() => ({}))) as {
      data?: { smsBatchId?: string };
      smsBatchId?: string;
    };
    const smsBatchId = json.data?.smsBatchId ?? json.smsBatchId;
    this.logger.info({ phone: maskPhone(phone), smsBatchId }, 'TextBee SMS dispatched');
    return { smsBatchId };
  }

  async sendOtp(phone: string, code: string): Promise<void> {
    await this.sendRawSms(
      phone,
      `Your Vardhman School Uniforms login OTP is ${code}. Do not share this code with anyone.`
    );
  }

  async send(input: OutboundSendInput): Promise<void> {
    const message = formatOrderSmsMessage(input.template, input.payload);
    await this.sendRawSms(input.recipient, message);
  }
}
