import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/AppError';

export function notFoundMiddleware(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'NOT_FOUND', `Route not found: ${req.method} ${req.path}`));
}
