import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { HealthService } from '../services/healthService';

export class HealthController extends BaseController {
  constructor(private readonly healthService: HealthService) {
    super();
  }

  async getHealth(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const report = await this.healthService.check();
      const statusCode = report.status === 'ok' ? 200 : 503;
      this.handleSuccess(res, report, statusCode);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
