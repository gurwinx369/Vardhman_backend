import { Router, type RequestHandler } from 'express';
import type { InventoryController } from '../controllers/InventoryController';
import { requireRole } from '../middleware/roleMiddleware';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  adjustStockSchema,
  lowStockQuerySchema,
  variantIdParamSchema,
} from '../validators/inventory.schema';

export function createInventoryRoutes(
  inventoryController: InventoryController,
  authMiddleware: RequestHandler
): Router {
  const router = Router();
  const guard = [authMiddleware, requireRole('staff', 'admin')];

  router.post(
    '/variants/:id/stock-adjustments',
    ...guard,
    validateMiddleware({ params: variantIdParamSchema, body: adjustStockSchema }),
    asyncErrorWrapper((req, res, next) => inventoryController.adjustStock(req, res, next))
  );

  router.get(
    '/inventory/low-stock',
    ...guard,
    validateMiddleware({ query: lowStockQuerySchema }),
    asyncErrorWrapper((req, res, next) => inventoryController.listLowStock(req, res, next))
  );

  return router;
}
