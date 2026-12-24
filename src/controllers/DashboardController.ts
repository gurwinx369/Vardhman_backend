import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { DashboardService } from '../services/dashboardService';

export class DashboardController extends BaseController {
  constructor(private readonly dashboardService: DashboardService) {
    super();
  }

  async getSummary(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const summary = await this.dashboardService.getSummary();
      this.handleSuccess(res, summary, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
