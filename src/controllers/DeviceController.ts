import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { DeviceService } from '../services/deviceService';
import type {
  RegisterPushTokenInput,
  UnregisterPushTokenInput,
} from '../validators/device.schema';
import { AppError } from '../utils/AppError';

function getUserId(req: Request): string {
  const id = req.auth?.user.id;
  if (!id) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  return id;
}

export class DeviceController extends BaseController {
  constructor(private readonly deviceService: DeviceService) {
    super();
  }

  async register(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await this.deviceService.registerToken(
        getUserId(req),
        req.body as RegisterPushTokenInput
      );
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async unregister(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { token } = req.body as UnregisterPushTokenInput;
      await this.deviceService.unregisterToken(getUserId(req), token);
      res.status(204).send();
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
