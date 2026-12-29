import type { Logger } from 'pino';
import type { EmailSender } from './senders';
import {
  maskEmail,
  type NotificationMessageSender,
  type OutboundSendInput,
} from './notificationSender';

const RESEND_API_URL = 'https://api.resend.com/emails';
const REQUEST_TIMEOUT_MS = 10_000;

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatIstDateTime(raw: unknown): string {
  if (!raw) return '';
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) return String(raw);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d) + ' IST';
}

function buildOrderEmailContent(template: string, payload: Record<string, unknown>): {
  subject: string;
  text: string;
  html: string;
} {
  const orderNumber = String(payload.orderNumber ?? 'your order');
  const status = String(payload.status ?? 'updated');
  const total = payload.total !== undefined ? `Rs. ${payload.total}` : '';
  const deliveryStr = formatIstDateTime(payload.deliveryDateTime);
  const adminPhone = payload.adminContactPhone ? String(payload.adminContactPhone) : '';
  const reason = payload.reason ? String(payload.reason) : '';

  const subjects: Record<string, string> = {
    order_placed: `Order Confirmed — ${orderNumber}`,
    order_accepted: `Order Accepted — ${orderNumber}`,
    order_rejected: `Order Rejected — ${orderNumber}`,
    order_shipped: `Order Shipped — ${orderNumber}`,
    order_out_for_delivery: `Out for Delivery — ${orderNumber}`,
    order_delivered: `Order Delivered — ${orderNumber}`,
    order_cancelled: `Order Cancelled — ${orderNumber}`,
  };
  const subject = subjects[template] ?? `Order Update — ${orderNumber}`;

  let summaryLine = total
    ? `Your Vardhman School Uniforms order ${orderNumber} (${total}) is now: ${status}.`
    : `Your Vardhman School Uniforms order ${orderNumber} is now: ${status}.`;
  if (template === 'order_accepted') {
    const parts = [`Your Vardhman School Uniforms order ${orderNumber} has been accepted.`];
    if (deliveryStr) parts.push(`Scheduled delivery: ${deliveryStr}.`);
    if (adminPhone) parts.push(`Contact: ${adminPhone}.`);
    summaryLine = parts.join(' ');
  } else if (template === 'order_rejected') {
    const parts = [`Your Vardhman School Uniforms order ${orderNumber} could not be accepted and was rejected.`];
    if (reason) parts.push(`Reason: ${reason}.`);
    summaryLine = parts.join(' ');
  }

  return {
    subject,
    text: summaryLine,
    html: `<div style="font-family:Arial,sans-serif;color:#111827;line-height:1.5"><h2>${escapeHtml(subject)}</h2><p>${escapeHtml(summaryLine)}</p><p style="color:#6B7280;font-size:12px">Vardhman School Uniforms</p></div>`,
  };
}

/**
 * Zero-dependency Resend email provider using Node fetch.
 * In test mode without a custom domain, defaults to `onboarding@resend.dev`.
 */
export class ResendEmailSender implements EmailSender {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly logger: Logger
  ) {
    if (!apiKey) {
      throw new Error('EMAIL_API_KEY (Resend) is required');
    }
  }

  async sendEmail(params: {
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<{ id: string }> {
    const res = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.from,
        to: [params.to],
        subject: params.subject,
        text: params.text,
        html: params.html,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { message?: string; name?: string } | null;
      const msg = errBody?.message ?? `Resend email failed (${res.status})`;
      throw new Error(msg);
    }

    const data = (await res.json()) as { id: string };
    this.logger.info({ to: maskEmail(params.to), emailId: data.id }, 'Resend email dispatched');
    return data;
  }

  async sendPasswordReset(email: string, resetUrl: string): Promise<void> {
    const safeUrl = escapeHtml(resetUrl);
    await this.sendEmail({
      to: email,
      subject: 'Vardhman Admin — Set / Reset Your Password',
      text: `Use this link to set or reset your Vardhman Admin password:\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;color:#111827;line-height:1.5"><h2>Vardhman Admin Password</h2><p>Click the link below to set or reset your password:</p><p><a href="${safeUrl}">Reset Password</a></p><p style="color:#6B7280;font-size:12px">If you did not request this, you can ignore this email.</p></div>`,
    });
  }

  async sendOutboundOrderEmail(input: OutboundSendInput): Promise<void> {
    const content = buildOrderEmailContent(input.template, input.payload);
    await this.sendEmail({
      to: input.recipient,
      ...content,
    });
  }
}

/**
 * Routes email messages to Resend and SMS messages to the configured SMS sender.
 */
export class HybridNotificationSender implements NotificationMessageSender {
  constructor(
    private readonly emailSender: ResendEmailSender,
    private readonly smsFallback: NotificationMessageSender
  ) {}

  async send(input: OutboundSendInput): Promise<void> {
    if (input.channel === 'email') {
      await this.emailSender.sendOutboundOrderEmail(input);
      return;
    }
    await this.smsFallback.send(input);
  }
}
