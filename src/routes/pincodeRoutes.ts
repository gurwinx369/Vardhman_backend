import { Router, type RequestHandler } from 'express';
import type { PincodeController } from '../controllers/PincodeController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  adminPincodeListQuerySchema,
  createPincodeSchema,
  pincodeParamSchema,
  updatePincodeSchema,
} from '../validators/pincode.schema';

export function createPublicPincodeRoutes(controller: PincodeController): Router {
  const router = Router();
  router.get(
    '/',
    asyncErrorWrapper((req, res, next) => controller.listPublic(req, res, next))
  );
  return router;
}

export function createAdminPincodeRoutes(
  controller: PincodeController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();
  const staffGuard = [authMiddleware, requireRole('staff', 'admin')];
  const adminGuard = [authMiddleware, requireRole('admin')];

  router.get(
    '/',
    ...staffGuard,
    validateMiddleware({ query: adminPincodeListQuerySchema }),
    asyncErrorWrapper((req, res, next) => controller.listAdmin(req, res, next))
  );

  router.post(
    '/',
    ...adminGuard,
    validateMiddleware({ body: createPincodeSchema }),
    asyncErrorWrapper((req, res, next) => controller.create(req, res, next))
  );

  router.patch(
    '/:pincode',
    ...adminGuard,
    validateMiddleware({ params: pincodeParamSchema, body: updatePincodeSchema }),
    asyncErrorWrapper((req, res, next) => controller.update(req, res, next))
  );

  return router;
}
