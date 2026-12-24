import { Router, type RequestHandler } from 'express';
import type { NotificationController } from '../controllers/NotificationController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  notificationIdParamSchema,
  notificationListQuerySchema,
} from '../validators/notification.schema';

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
