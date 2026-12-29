import { Router, type RequestHandler } from 'express';
import type { OrderController } from '../controllers/OrderController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { createCheckoutRateLimiter } from '../middleware/rateLimitMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  acceptOrderSchema,
  adminOrderListQuerySchema,
  checkoutQuoteSchema,
  createOrderSchema,
  customerOrderListQuerySchema,
  orderIdParamSchema,
  recentOrdersQuerySchema,
  rejectOrderSchema,
  updateOrderStatusSchema,
} from '../validators/order.schema';

export function createCustomerOrderRoutes(
  controller: OrderController,
  authMiddleware: RequestHandler,
  isTest: boolean
): Router {
  const router = Router();
  const checkoutLimiter = createCheckoutRateLimiter(isTest);

  router.post(
    '/checkout/quote',
    authMiddleware,
    checkoutLimiter,
    validateMiddleware({ body: checkoutQuoteSchema }),
    asyncErrorWrapper((req, res, next) => controller.quote(req, res, next))
  );

  router.post(
    '/orders',
    authMiddleware,
    checkoutLimiter,
    validateMiddleware({ body: createOrderSchema }),
    asyncErrorWrapper((req, res, next) => controller.createOrder(req, res, next))
  );

  router.get(
    '/orders',
    authMiddleware,
    validateMiddleware({ query: customerOrderListQuerySchema }),
    asyncErrorWrapper((req, res, next) => controller.listCustomerOrders(req, res, next))
  );

  router.get(
    '/orders/:id',
    authMiddleware,
    validateMiddleware({ params: orderIdParamSchema }),
    asyncErrorWrapper((req, res, next) => controller.getCustomerOrder(req, res, next))
  );

  router.get(
    '/orders/:id/stream',
    authMiddleware,
    validateMiddleware({ params: orderIdParamSchema }),
    asyncErrorWrapper((req, res, next) => controller.streamOrder(req, res, next))
  );

  router.post(
    '/orders/:id/reorder',
    authMiddleware,
    validateMiddleware({ params: orderIdParamSchema }),
    asyncErrorWrapper((req, res, next) => controller.reorder(req, res, next))
  );

  return router;
}

export function createAdminOrderRoutes(
  controller: OrderController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();
  const guard = [authMiddleware, requireRole('staff', 'admin')];

  // Register /recent BEFORE /:id so it never hits UUID validation
  router.get(
    '/recent',
    ...guard,
    validateMiddleware({ query: recentOrdersQuerySchema }),
    asyncErrorWrapper((req, res, next) => controller.listRecentOrders(req, res, next))
  );

  router.get(
    '/',
    ...guard,
    validateMiddleware({ query: adminOrderListQuerySchema }),
    asyncErrorWrapper((req, res, next) => controller.listAdminOrders(req, res, next))
  );

  router.get(
    '/:id',
    ...guard,
    validateMiddleware({ params: orderIdParamSchema }),
    asyncErrorWrapper((req, res, next) => controller.getAdminOrder(req, res, next))
  );

  router.patch(
    '/:id/status',
    ...guard,
    validateMiddleware({ params: orderIdParamSchema, body: updateOrderStatusSchema }),
    asyncErrorWrapper((req, res, next) => controller.updateAdminOrderStatus(req, res, next))
  );

  router.post(
    '/:id/accept',
    ...guard,
    validateMiddleware({ params: orderIdParamSchema, body: acceptOrderSchema }),
    asyncErrorWrapper((req, res, next) => controller.acceptOrder(req, res, next))
  );

  router.post(
    '/:id/reject',
    ...guard,
    validateMiddleware({ params: orderIdParamSchema, body: rejectOrderSchema }),
    asyncErrorWrapper((req, res, next) => controller.rejectOrder(req, res, next))
  );

  return router;
}
