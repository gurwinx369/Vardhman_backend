import express, { type Express } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import type { UnifiedConfig } from './config/unifiedConfig';
import { createLogger } from './utils/logger';
import { requestIdMiddleware } from './middleware/requestIdMiddleware';
import { createHttpLogger } from './middleware/httpLoggerMiddleware';
import { csrfMiddleware } from './middleware/csrfMiddleware';
import { notFoundMiddleware } from './middleware/notFoundMiddleware';
import { errorMiddleware } from './middleware/errorMiddleware';
import { createApiRouter, type RouteDependencies } from './routes';
import { AppError } from './utils/AppError';

export function createApp(config: UnifiedConfig, deps: RouteDependencies): Express {
  const app = express();
  const logger = createLogger(config.logLevel);

  app.disable('x-powered-by');
  if (config.trustProxy > 0) {
    app.set('trust proxy', config.trustProxy);
  }

  // Request tracing + structured logging (redacts sensitive headers/fields)
  app.use(requestIdMiddleware);
  if (!config.isTest) {
    app.use(createHttpLogger(logger));
  }

  // Security headers
  app.use(helmet());

  // Strict CORS allowlist (expose X-Total-Count for storefront pagination)
  const allowedOrigins = new Set(config.cors.origins);
  app.use(
    cors({
      origin(origin, callback) {
        // Allow server-to-server / native mobile requests with no Origin header
        if (!origin) return callback(null, true);
        if (allowedOrigins.has(origin.replace(/\/+$/, ''))) {
          return callback(null, true);
        }
        return callback(new AppError(403, 'FORBIDDEN', 'Origin not allowed by CORS'));
      },
      credentials: true,
      exposedHeaders: ['X-Total-Count', 'X-Request-Id'],
    })
  );

  // Baseline global rate limit (stricter per-route limits added in Module 2)
  if (!config.isTest) {
    app.use(
      rateLimit({
        windowMs: config.rateLimit.windowMs,
        limit: config.rateLimit.max,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        handler(_req, res) {
          res.status(429).json({
            code: 'RATE_LIMITED',
            message: 'Too many requests, please try again later',
            details: [],
          });
        },
      })
    );
  }

  // Raw body parser strictly for Razorpay webhooks BEFORE express.json()
  // so HMAC-SHA256 verification hashes the exact untouched wire bytes.
  app.use(
    '/api/v1/payments/webhook',
    express.raw({ type: 'application/json', limit: '256kb' })
  );

  // Bounded JSON parsing, cookies & CSRF check for cookie-authenticated mutations
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(csrfMiddleware);

  // Mount /api/v1 routes
  app.use(
    '/api/v1',
    createApiRouter({
      ...deps,
      isTest: config.isTest,
      enablePhoneOtp: deps.enablePhoneOtp ?? config.auth.enablePhoneOtp,
    })
  );

  // 404 & centralized error handler
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}
