import type { MessageChannel } from '@prisma/client';
import type { Logger } from 'pino';

export interface OutboundSendInput {
  channel: MessageChannel;
  recipient: string;
  template: string;
  payload: Record<string, unknown>;
}

export interface NotificationMessageSender {
  send(input: OutboundSendInput): Promise<void>;
}

export function maskPhone(phone: string): string {
  if (phone.length < 4) return '****';
  return `${'*'.repeat(phone.length - 4)}${phone.slice(-4)}`;
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const head = local.slice(0, 2);
  return `${head}***@${domain}`;
}

export function maskPushTarget(recipient: string): string {
  if (recipient === 'staff:all') return 'staff:all';
  if (recipient.startsWith('user:')) return `user:***${recipient.slice(-6)}`;
  return '***';
}

export function maskRecipient(channel: MessageChannel, recipient: string): string {
  if (channel === 'sms') return maskPhone(recipient);
  if (channel === 'push') return maskPushTarget(recipient);
  return maskEmail(recipient);
}

/**
 * Local development / test sender used until real DLT SMS / email vendor keys
 * are configured. Fails closed in production and never logs raw PII.
 */
export class DevNotificationSender implements NotificationMessageSender {
  constructor(
    private readonly logger: Logger,
    private readonly isProduction: boolean
  ) {}

  async send(input: OutboundSendInput): Promise<void> {
    if (this.isProduction) {
      throw new Error(`Notification provider for channel "${input.channel}" is not configured for production`);
    }
    this.logger.info(
      {
        channel: input.channel,
        recipient: maskRecipient(input.channel, input.recipient),
        template: input.template,
      },
      'DEV notification message dispatched'
    );
  }
}
