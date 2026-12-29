import type { NextFunction, Request, Response } from 'express';
import { BaseController } from './BaseController';
import type { OrderService } from '../services/orderService';
import {
  IDEMPOTENCY_KEY_REGEX,
  type AcceptOrderInput,
  type AdminOrderListQuery,
  type CheckoutQuoteInput,
  type CreateOrderInput,
  type CustomerOrderListQuery,
  type RejectOrderInput,
  type UpdateOrderStatusInput,
} from '../validators/order.schema';
import { AppError } from '../utils/AppError';

function getUserId(req: Request): string {
  const id = req.auth?.user.id;
  if (!id) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  return id;
}

export class OrderController extends BaseController {
  constructor(
    private readonly orderService: OrderService,
    private readonly sseHeartbeatMs = 25_000
  ) {
    super();
  }

  async quote(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await this.orderService.quote(getUserId(req), req.body as CheckoutQuoteInput);
      this.handleSuccess(res, result, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async createOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawKey = req.header('idempotency-key')?.trim();
      if (!rawKey || !IDEMPOTENCY_KEY_REGEX.test(rawKey)) {
        return next(
          new AppError(
            400,
            'VALIDATION_ERROR',
            'A valid Idempotency-Key header (8-128 chars: letters, digits, ., _, :, -) is required'
          )
        );
      }
      const { order, created } = await this.orderService.createOrder(
        getUserId(req),
        rawKey,
        req.body as CreateOrderInput
      );
      this.handleSuccess(res, order, created ? 201 : 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listCustomerOrders(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as CustomerOrderListQuery;
      const { items, total } = await this.orderService.listCustomerOrders(getUserId(req), query);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getCustomerOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      this.handleSuccess(res, await this.orderService.getCustomerOrder(getUserId(req), id), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async reorder(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      this.handleSuccess(res, await this.orderService.reorder(getUserId(req), id), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listRecentOrders(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const limit = (res.locals.validated?.query?.limit ?? 10) as number;
      this.handleSuccess(res, await this.orderService.listRecentOrders(limit), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async listAdminOrders(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = (res.locals.validated?.query ?? {}) as AdminOrderListQuery;
      const { items, total } = await this.orderService.listAdminOrders(query);
      this.handleList(res, items, total, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async getAdminOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      this.handleSuccess(res, await this.orderService.getAdminOrder(id), 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async updateAdminOrderStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const updated = await this.orderService.updateAdminOrderStatus(
        id,
        getUserId(req),
        req.body as UpdateOrderStatusInput
      );
      this.handleSuccess(res, updated, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async acceptOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const updated = await this.orderService.acceptOrder(
        id,
        getUserId(req),
        req.body as AcceptOrderInput
      );
      this.handleSuccess(res, updated, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async rejectOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const updated = await this.orderService.rejectOrder(
        id,
        getUserId(req),
        req.body as RejectOrderInput
      );
      this.handleSuccess(res, updated, 200);
    } catch (err) {
      this.handleError(err, next);
    }
  }

  async streamOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = (res.locals.validated?.params?.id ?? req.params.id) as string;
      const userId = getUserId(req);
      const role = req.auth?.user.role;
      const isStaff = role === 'staff' || role === 'admin';

      // Authorize strictly before opening stream (IDOR returns 404)
      const initial = isStaff
        ? await this.orderService.getAdminOrder(id)
        : await this.orderService.getCustomerOrder(userId, id);

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      res.write(`event: connected\ndata: ${JSON.stringify({ id: initial.id, status: initial.status })}\n\n`);

      const unsubscribe = this.orderService.subscribeOrderUpdates(id, (event) => {
        if (res.writableEnded) return;
        res.write(`event: order_updated\ndata: ${JSON.stringify(event)}\n\n`);
      });

      const heartbeat = setInterval(() => {
        if (res.writableEnded) return;
        res.write(': keepalive\n\n');
      }, this.sseHeartbeatMs);
      heartbeat.unref?.();

      const cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
      };

      req.on('close', cleanup);
      res.on('close', cleanup);
    } catch (err) {
      this.handleError(err, next);
    }
  }
}
