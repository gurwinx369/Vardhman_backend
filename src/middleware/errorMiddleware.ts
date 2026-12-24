import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { Sentry } from '../instrument';
import { AppError } from '../utils/AppError';
import type { ErrorResponseBody } from '../types/api';

interface BodyParserError extends Error {
  status?: number;
  type?: string;
}

export const errorMiddleware: ErrorRequestHandler = (err, req, res, _next) => {
  if (res.headersSent) return;

  // Zod validation error
  if (err instanceof ZodError) {
    const body: ErrorResponseBody = {
      code: 'VALIDATION_ERROR',
      message: 'Invalid request input',
      details: err.issues.map((i) => ({
        field: i.path.join('.'),
        message: i.message,
      })),
    };
    res.status(400).json(body);
    return;
  }

  // Known operational AppError
  if (err instanceof AppError) {
    if (!err.isOperational || err.statusCode >= 500) {
      Sentry.captureException(err);
    }
    const body: ErrorResponseBody = {
      code: err.code,
      message: err.message,
      details: err.details,
    };
    res.status(err.statusCode).json(body);
    return;
  }

  // Malformed JSON body / oversized payload from express.json()
  const parserErr = err as BodyParserError;
  if (parserErr?.type === 'entity.parse.failed') {
    const body: ErrorResponseBody = {
      code: 'VALIDATION_ERROR',
      message: 'Malformed JSON body',
      details: [],
    };
    res.status(400).json(body);
    return;
  }
  if (parserErr?.type === 'entity.too.large') {
    const body: ErrorResponseBody = {
      code: 'VALIDATION_ERROR',
      message: 'Request payload exceeds limit',
      details: [],
    };
    res.status(413).json(body);
    return;
  }

  // Unexpected errors: report to Sentry, never leak internal details or stack traces
  Sentry.captureException(err);
  req.log?.error({ err, requestId: res.locals.requestId }, 'Unhandled error');

  const body: ErrorResponseBody = {
    code: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred',
    details: [],
  };
  res.status(500).json(body);
};
