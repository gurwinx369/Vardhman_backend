import type { NextFunction, Response } from 'express';
import { setTotalCountHeader } from '../utils/pagination';

export abstract class BaseController {
  /**
   * Sends bare JSON payload directly (no { data } or { items } wrapper).
   */
  protected handleSuccess<T>(res: Response, payload: T, statusCode = 200): void {
    res.status(statusCode).json(payload);
  }

  /**
   * Sends bare JSON array and exposes total count in X-Total-Count header.
   */
  protected handleList<T>(res: Response, items: T[], total: number, statusCode = 200): void {
    setTotalCountHeader(res, total);
    res.status(statusCode).json(items);
  }

  /**
   * Delegates errors to centralized errorMiddleware (Sentry + normalized envelope).
   */
  protected handleError(err: unknown, next: NextFunction): void {
    next(err);
  }
}
