import { Router, type RequestHandler } from 'express';
import type { StaffController } from '../controllers/StaffController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  adminResetPasswordSchema,
  createStaffSchema,
  staffIdParamSchema,
  staffListQuerySchema,
  updateStaffSchema,
} from '../validators/staff.schema';

export function createAdminStaffRoutes(
  controller: StaffController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();
  // Strictly admin-only (staff and customer receive 403 FORBIDDEN)
  const adminGuard = [authMiddleware, requireRole('admin')];

  router.get(
    '/',
    ...adminGuard,
    validateMiddleware({ query: staffListQuerySchema }),
    asyncErrorWrapper((req, res, next) => controller.list(req, res, next))
  );

  router.post(
    '/',
    ...adminGuard,
    validateMiddleware({ body: createStaffSchema }),
    asyncErrorWrapper((req, res, next) => controller.invite(req, res, next))
  );

  router.patch(
    '/:id',
    ...adminGuard,
    validateMiddleware({ params: staffIdParamSchema, body: updateStaffSchema }),
    asyncErrorWrapper((req, res, next) => controller.update(req, res, next))
  );

  router.post(
    '/:id/reset-password',
    ...adminGuard,
    validateMiddleware({ params: staffIdParamSchema, body: adminResetPasswordSchema }),
    asyncErrorWrapper((req, res, next) => controller.resetPassword(req, res, next))
  );

  return router;
}
