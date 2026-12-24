import { Router, type RequestHandler } from 'express';
import type { AfterSaleController } from '../controllers/AfterSaleController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import {
  createCheckoutRateLimiter,
  createRefundRateLimiter,
} from '../middleware/rateLimitMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  adminExchangeListQuerySchema,
  cancelOrderSchema,
  createExchangeSchema,
  entityIdParamSchema,
  issueRefundSchema,
  updateExchangeStatusSchema,
} from '../validators/afterSale.schema';

export function createCustomerAfterSaleRoutes(
  controller: AfterSaleController,
  authMiddleware: RequestHandler,
  isTest: boolean
): Router {
  const router = Router();
  const actionLimiter = createCheckoutRateLimiter(isTest);

  router.post(
    '/:id/cancel',
    authMiddleware,
    actionLimiter,
    validateMiddleware({ params: entityIdParamSchema, body: cancelOrderSchema }),
    asyncErrorWrapper((req, res, next) => controller.cancelOrder(req, res, next))
  );

  router.post(
    '/:id/exchange',
    authMiddleware,
    actionLimiter,
    validateMiddleware({ params: entityIdParamSchema, body: createExchangeSchema }),
    asyncErrorWrapper((req, res, next) => controller.requestExchange(req, res, next))
  );

  router.get(
    '/:id/invoice',
    authMiddleware,
    validateMiddleware({ params: entityIdParamSchema }),
    asyncErrorWrapper((req, res, next) => controller.downloadInvoice(req, res, next))
  );

  return router;
}

export function createAdminAfterSaleRoutes(
  controller: AfterSaleController,
  authMiddleware: RequestHandler,
  isTest: boolean
): Router {
  const router = Router();
  const staffGuard = [authMiddleware, requireRole('staff', 'admin')];
  const adminOnlyGuard = [authMiddleware, requireRole('admin')];
  const refundLimiter = createRefundRateLimiter(isTest);

  router.get(
    '/exchanges',
    ...staffGuard,
    validateMiddleware({ query: adminExchangeListQuerySchema }),
    asyncErrorWrapper((req, res, next) => controller.listAdminExchanges(req, res, next))
  );

  router.patch(
    '/exchanges/:id',
    ...staffGuard,
    validateMiddleware({ params: entityIdParamSchema, body: updateExchangeStatusSchema }),
    asyncErrorWrapper((req, res, next) => controller.updateExchangeStatus(req, res, next))
  );

  // Admin-only refund endpoint (staff receives 403 FORBIDDEN)
  router.post(
    '/orders/:id/refund',
    ...adminOnlyGuard,
    refundLimiter,
    validateMiddleware({ params: entityIdParamSchema, body: issueRefundSchema }),
    asyncErrorWrapper((req, res, next) => controller.issueRefund(req, res, next))
  );

  return router;
}
