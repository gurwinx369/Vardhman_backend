import { Router, type RequestHandler } from 'express';
import type { DashboardController } from '../controllers/DashboardController';
import { requireRole } from '../middleware/roleMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';

export function createDashboardRoutes(
  controller: DashboardController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();
  router.get(
    '/summary',
    authMiddleware,
    requireRole('staff', 'admin'),
    asyncErrorWrapper((req, res, next) => controller.getSummary(req, res, next))
  );
  return router;
}
