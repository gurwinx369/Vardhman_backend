import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { AppError } from '../utils/AppError';

interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

/**
 * Validates request body/query/params using Zod schemas.
 * Stores parsed results on res.locals.validated to stay compatible with Express 5
 * (where req.query is read-only).
 */
export function validateMiddleware(schemas: ValidationSchemas): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const details: Array<{ field: string; message: string }> = [];
    const validated: Record<string, unknown> = {};

    const targets: Array<['body' | 'query' | 'params', ZodType | undefined]> = [
      ['body', schemas.body],
      ['query', schemas.query],
      ['params', schemas.params],
    ];

    for (const [key, schema] of targets) {
      if (!schema) continue;
      const result = schema.safeParse(req[key]);
      if (!result.success) {
        for (const issue of result.error.issues) {
          const path = issue.path.length > 0 ? `${key}.${issue.path.join('.')}` : key;
          details.push({ field: path, message: issue.message });
        }
      } else {
        validated[key] = result.data;
        if (key === 'body') req.body = result.data;
      }
    }

    if (details.length > 0) {
      return next(new AppError(400, 'VALIDATION_ERROR', 'Invalid request input', details));
    }

    res.locals.validated = { ...(res.locals.validated as object), ...validated };
    return next();
  };
}
