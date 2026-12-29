import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { StaffService } from '../services/staffService';
import type {
  AdminResetPasswordInput,
  CreateStaffInput,
  StaffListQuery,
  UpdateStaffInput,
} from '../validators/staff.schema';
import { AppError } from '../utils/AppError';

function getActorId(req: Request): string {
  const id = req.auth?.user.id;
  if (!id) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  return id;
}

export class StaffController extends BaseController {
  constructor(private readonly staffService: StaffService) {
    super();
  }

  async list(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as StaffListQuery;
      const { items, total } = await this.staffService.listStaff(query);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async invite(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const created = await this.staffService.inviteStaff(
        getActorId(req),
        req.body as CreateStaffInput
      );
      this.handleSuccess(res, created, 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const updated = await this.staffService.updateStaff(
        getActorId(req),
        id,
        req.body as UpdateStaffInput
      );
      this.handleSuccess(res, updated, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async resetPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const { newPassword } = req.body as AdminResetPasswordInput;
      const result = await this.staffService.resetStaffPassword(
        getActorId(req),
        id,
        newPassword
      );
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
