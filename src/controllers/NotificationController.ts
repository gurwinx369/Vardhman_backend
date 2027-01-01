import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { NotificationService } from '../services/notificationService';
import type {
  CustomerNotificationDeleteQuery,
  CustomerNotificationListQuery,
  NotificationListQuery,
} from '../validators/notification.schema';
import { AppError } from '../utils/AppError';

function getUserId(req: Request): string {
  const id = req.auth?.user.id;
  if (!id) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  return id;
}

export class NotificationController extends BaseController {
  constructor(private readonly notificationService: NotificationService) {
    super();
  }

  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as NotificationListQuery;
      const { items, total } = await this.notificationService.listAdminNotifications(
        getUserId(req),
        query
      );
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async markRead(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const result = await this.notificationService.markRead(getUserId(req), id);
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async markAllRead(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await this.notificationService.markAllRead(getUserId(req));
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listForCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as CustomerNotificationListQuery;
      const { items, total } = await this.notificationService.listCustomerNotifications(
        getUserId(req),
        query
      );
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async markReadForCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const result = await this.notificationService.markCustomerRead(getUserId(req), id);
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async markAllReadForCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await this.notificationService.markAllCustomerRead(getUserId(req));
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async deleteForCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      await this.notificationService.deleteCustomerNotification(getUserId(req), id);
      res.status(204).send();
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async deleteAllForCustomer(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as CustomerNotificationDeleteQuery;
      const result = await this.notificationService.deleteAllCustomerNotifications(
        getUserId(req),
        query.category ?? 'all'
      );
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
