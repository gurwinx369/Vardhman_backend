import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { AfterSaleService } from '../services/afterSaleService';
import type {
  AdminExchangeListQuery,
  CancelOrderInput,
  CreateExchangeInput,
  IssueRefundInput,
  UpdateExchangeStatusInput,
} from '../validators/afterSale.schema';
import { AppError } from '../utils/AppError';

function getAuthUser(req: Request) {
  const user = req.auth?.user;
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  return user;
}

export class AfterSaleController extends BaseController {
  constructor(private readonly afterSaleService: AfterSaleService) {
    super();
  }

  async cancelOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = getAuthUser(req);
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const result = await this.afterSaleService.cancelOrder(
        user.id,
        id,
        req.body as CancelOrderInput
      );
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async requestExchange(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = getAuthUser(req);
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const created = await this.afterSaleService.requestExchange(
        user.id,
        id,
        req.body as CreateExchangeInput
      );
      this.handleSuccess(res, created, 201);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async downloadInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = getAuthUser(req);
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const { filename, buffer } = await this.afterSaleService.generateInvoice(
        { id: user.id, role: user.role },
        id
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Length', String(buffer.length));
      res.status(200).end(buffer);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listAdminExchanges(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as AdminExchangeListQuery;
      const { items, total } = await this.afterSaleService.listAdminExchanges(query);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async updateExchangeStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = getAuthUser(req);
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const updated = await this.afterSaleService.updateExchangeStatus(
        id,
        user.id,
        req.body as UpdateExchangeStatusInput
      );
      this.handleSuccess(res, updated, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async issueRefund(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = getAuthUser(req);
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const result = await this.afterSaleService.issueRefund(
        id,
        user.id,
        req.body as IssueRefundInput
      );
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
