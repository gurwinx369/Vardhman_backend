import { Router, type RequestHandler } from 'express';
import type { NotificationController } from '../controllers/NotificationController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  customerNotificationDeleteQuerySchema,
  customerNotificationListQuerySchema,
  notificationIdParamSchema,
  notificationListQuerySchema,
} from '../validators/notification.schema';

export function createCustomerNotificationRoutes(
  controller: NotificationController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();

  router.get(
    '/',
    authMiddleware,
    validateMiddleware({ query: customerNotificationListQuerySchema }),
    asyncErrorWrapper((req, res, next) => controller.listForCustomer(req, res, next))
  );

  // Register static /mark-all-read BEFORE /:id/read
  router.post(
    '/mark-all-read',
    authMiddleware,
    asyncErrorWrapper((req, res, next) => controller.markAllReadForCustomer(req, res, next))
  );

  router.post(
    '/:id/read',
    authMiddleware,
    validateMiddleware({ params: notificationIdParamSchema }),
    asyncErrorWrapper((req, res, next) => controller.markReadForCustomer(req, res, next))
  );

  router.delete(
    '/:id',
    authMiddleware,
    validateMiddleware({ params: notificationIdParamSchema }),
    asyncErrorWrapper((req, res, next) => controller.deleteForCustomer(req, res, next))
  );

  router.delete(
    '/',
    authMiddleware,
    validateMiddleware({ query: customerNotificationDeleteQuerySchema }),
    asyncErrorWrapper((req, res, next) => controller.deleteAllForCustomer(req, res, next))
  );

  return router;
}

export function createAdminNotificationRoutes(
  controller: NotificationController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();
  const guard = [authMiddleware, requireRole('staff', 'admin')];

  router.get(
    '/',
    ...guard,
    validateMiddleware({ query: notificationListQuerySchema }),
    asyncErrorWrapper((req, res, next) => controller.list(req, res, next))
  );

  // Register static /mark-all-read BEFORE /:id/read
  router.post(
    '/mark-all-read',
    ...guard,
    asyncErrorWrapper((req, res, next) => controller.markAllRead(req, res, next))
  );

  router.post(
    '/:id/read',
    ...guard,
    validateMiddleware({ params: notificationIdParamSchema }),
    asyncErrorWrapper((req, res, next) => controller.markRead(req, res, next))
  );

  return router;
}
