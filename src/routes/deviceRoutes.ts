import { Router, type RequestHandler } from 'express';
import type { DeviceController } from '../controllers/DeviceController';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  registerPushTokenSchema,
  unregisterPushTokenSchema,
} from '../validators/device.schema';

export function createDeviceRoutes(
  controller: DeviceController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();

  router.post(
    '/push-token',
    authMiddleware,
    validateMiddleware({ body: registerPushTokenSchema }),
    asyncErrorWrapper((req, res, next) => controller.register(req, res, next))
  );

  router.delete(
    '/push-token',
    authMiddleware,
    validateMiddleware({ body: unregisterPushTokenSchema }),
    asyncErrorWrapper((req, res, next) => controller.unregister(req, res, next))
  );

  return router;
}
