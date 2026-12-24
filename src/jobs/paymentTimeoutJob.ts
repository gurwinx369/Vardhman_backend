import type { Logger } from 'pino';
import { Sentry } from '../instrument';
import type { PaymentService } from '../services/paymentService';

export interface PaymentTimeoutJobHandle {
  stop: () => void;
}

export function startPaymentTimeoutJob(
  paymentService: PaymentService,
  intervalMs: number,
  logger: Logger
): PaymentTimeoutJobHandle {
  const timer = setInterval(() => {
    void paymentService.expireStalePayments().catch((err) => {
      Sentry.captureException(err, { extra: { job: 'paymentTimeoutJob' } });
      logger.error({ err }, 'Payment timeout sweep failed');
    });
  }, intervalMs);

  // Do not hold the Node.js event loop open solely for the background sweep
  timer.unref();

  return {
    stop: () => clearInterval(timer),
  };
}
