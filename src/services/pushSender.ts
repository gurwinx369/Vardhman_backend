import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import type { Logger } from 'pino';

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushSendBatchResult {
  sent: number;
  invalidTokens: string[];
}

export interface PushSender {
  sendMulticast(tokens: string[], message: PushMessage): Promise<PushSendBatchResult>;
}

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

export class FirebasePushSender implements PushSender {
  private readonly app: App;

  constructor(credentials: {
    projectId: string;
    clientEmail: string;
    privateKey: string;
  }) {
    const existing = getApps().find((a) => a.name === 'vardhman-fcm');
    this.app =
      existing ??
      initializeApp(
        {
          credential: cert({
            projectId: credentials.projectId,
            clientEmail: credentials.clientEmail,
            privateKey: credentials.privateKey,
          }),
        },
        'vardhman-fcm'
      );
  }

  async sendMulticast(tokens: string[], message: PushMessage): Promise<PushSendBatchResult> {
    if (tokens.length === 0) return { sent: 0, invalidTokens: [] };

    const messaging = getMessaging(this.app);
    const invalidTokens: string[] = [];
    let sent = 0;
    let transientFailures = 0;
    let lastTransientError = 'FCM push delivery failed';

    // FCM limits sendEachForMulticast to 500 tokens per call
    for (let i = 0; i < tokens.length; i += 500) {
      const chunk = tokens.slice(i, i + 500);
      const res = await messaging.sendEachForMulticast({
        tokens: chunk,
        notification: {
          title: message.title,
          body: message.body,
        },
        data: message.data,
        android: { priority: 'high' },
      });

      res.responses.forEach((resp, idx) => {
        if (resp.success) {
          sent++;
        } else {
          const code = resp.error?.code ?? '';
          if (INVALID_TOKEN_CODES.has(code)) {
            invalidTokens.push(chunk[idx]);
          } else {
            transientFailures++;
            lastTransientError = resp.error?.message || code || lastTransientError;
          }
        }
      });
    }

    // Only throw when every non-invalid target failed transiently so outbox retries engage
    if (sent === 0 && transientFailures > 0) {
      throw new Error(lastTransientError);
    }

    return { sent, invalidTokens };
  }
}

/**
 * Development / unconfigured fallback push sender.
 * Never logs raw FCM tokens. In production without Firebase keys, logs a warning
 * and returns cleanly so core order/SMS/email flows keep running.
 */
export class DevPushSender implements PushSender {
  constructor(
    private readonly logger: Logger,
    private readonly isProduction: boolean
  ) {}

  async sendMulticast(tokens: string[], message: PushMessage): Promise<PushSendBatchResult> {
    if (this.isProduction) {
      this.logger.warn(
        { tokenCount: tokens.length, type: message.data?.type ?? 'unknown' },
        'FCM credentials not configured; skipping push notification in production'
      );
      return { sent: 0, invalidTokens: [] };
    }

    this.logger.info(
      {
        tokenCount: tokens.length,
        title: message.title,
        type: message.data?.type ?? 'unknown',
      },
      'DEV push notification dispatched'
    );
    return { sent: tokens.length, invalidTokens: [] };
  }
}
