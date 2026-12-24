import { Router, type RequestHandler } from 'express';
import type { PaymentController } from '../controllers/PaymentController';
import { validateMiddleware } from '../middleware/validateMiddleware';
import {
  createPaymentVerifyRateLimiter,
  createPaymentWebhookRateLimiter,
} from '../middleware/rateLimitMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import { verifyPaymentSchema } from '../validators/payment.schema';

export function createPaymentRoutes(
  controller: PaymentController,
  authMiddleware: RequestHandler,
  isTest: boolean
): Router {
  const router = Router();
  const verifyLimiter = createPaymentVerifyRateLimiter(isTest);
  const webhookLimiter = createPaymentWebhookRateLimiter(isTest);

  router.post(
    '/verify',
    authMiddleware,
    verifyLimiter,
    validateMiddleware({ body: verifyPaymentSchema }),
    asyncErrorWrapper((req, res, next) => controller.verifyPayment(req, res, next))
  );

  // Webhook uses raw body + HMAC-SHA256 verification (no JWT, no CSRF cookie)
  router.post(
    '/webhook',
    webhookLimiter,
    asyncErrorWrapper((req, res, next) => controller.webhook(req, res, next))
  );

  return router;
}
