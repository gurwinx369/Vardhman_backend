import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { InventoryService } from '../services/inventoryService';
import type { AdjustStockInput, LowStockQuery } from '../validators/inventory.schema';
import { AppError } from '../utils/AppError';

export class InventoryController extends BaseController {
  constructor(private readonly inventoryService: InventoryService) {
    super();
  }

  async adjustStock(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const actorId = req.auth?.user.id;
      if (!actorId) {
        return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
      }
      const variantId = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const input = req.body as AdjustStockInput;
      const result = await this.inventoryService.adjustStock(variantId, input, actorId);
      this.handleSuccess(res, result, 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listLowStock(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as LowStockQuery;
      const { items, total } = await this.inventoryService.listLowStock(query);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
