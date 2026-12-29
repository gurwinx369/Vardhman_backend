import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { PincodeService } from '../services/pincodeService';
import type {
  AdminPincodeListQuery,
  CreatePincodeInput,
  UpdatePincodeInput,
} from '../validators/pincode.schema';
import { AppError } from '../utils/AppError';

function getActorId(req: Request): string {
  const id = req.auth?.user.id;
  if (!id) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  return id;
}

export class PincodeController extends BaseController {
  constructor(private readonly pincodeService: PincodeService) {
    super();
  }

  async listPublic(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const items = await this.pincodeService.listPublic();
      this.handleSuccess(res, items, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listAdmin(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as AdminPincodeListQuery;
      const { items, total } = await this.pincodeService.listAdmin(query);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const created = await this.pincodeService.create(
        getActorId(req),
        req.body as CreatePincodeInput
      );
      this.handleSuccess(res, created, 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const pincode = (res.locals.validated?.params?.pincode ?? req.params.pincode) as string;
      const updated = await this.pincodeService.update(
        getActorId(req),
        pincode,
        req.body as UpdatePincodeInput
      );
      this.handleSuccess(res, updated, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
