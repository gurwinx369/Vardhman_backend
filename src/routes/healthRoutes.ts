import { Router } from 'express';
import type { HealthController } from '../controllers/HealthController';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';

export function createHealthRoutes(healthController: HealthController): Router {
  const router = Router();
  router.get(
    '/health',
    asyncErrorWrapper((req, res, next) => healthController.getHealth(req, res, next))
  );
  return router;
}
