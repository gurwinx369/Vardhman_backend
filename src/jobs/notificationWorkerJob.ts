import type { Logger } from 'pino';
import { Sentry } from '../instrument';
import type { NotificationService } from '../services/notificationService';

export interface NotificationWorkerHandle {
  stop: () => void;
}

export function startNotificationWorkerJob(
  notificationService: NotificationService,
  intervalMs: number,
  logger: Logger
): NotificationWorkerHandle {
  const timer = setInterval(() => {
    void notificationService.processOutboxBatch().catch((err) => {
      Sentry.captureException(err, { extra: { job: 'notificationWorkerJob' } });
      logger.error({ err }, 'Notification outbox worker sweep failed');
    });
  }, intervalMs);

  timer.unref();

  return {
    stop: () => clearInterval(timer),
  };
}
