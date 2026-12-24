import { Router, type RequestHandler } from 'express';
import type { AuthController } from '../controllers/AuthController';
import { validateMiddleware } from '../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../utils/asyncErrorWrapper';
import {
  forgotPasswordSchema,
  loginSchema,
  otpRequestSchema,
  otpVerifySchema,
  refreshSchema,
  resetPasswordSchema,
} from '../validators/auth.schema';
import { createAuthRateLimiters } from '../middleware/rateLimitMiddleware';

export interface AuthRouteOptions {
  authController: AuthController;
  authMiddleware: RequestHandler;
  isTest: boolean;
}

export function createAuthRoutes(options: AuthRouteOptions): Router {
  const { authController, authMiddleware, isTest } = options;
  const router = Router();
  const limiters = createAuthRateLimiters(isTest);

  router.post(
    '/otp/request',
    limiters.otpRequest,
    validateMiddleware({ body: otpRequestSchema }),
    asyncErrorWrapper((req, res, next) => authController.requestOtp(req, res, next))
  );

  router.post(
    '/otp/verify',
    limiters.otpVerify,
    validateMiddleware({ body: otpVerifySchema }),
    asyncErrorWrapper((req, res, next) => authController.verifyOtp(req, res, next))
  );

  router.post(
    '/login',
    limiters.login,
    validateMiddleware({ body: loginSchema }),
    asyncErrorWrapper((req, res, next) => authController.login(req, res, next))
  );

  router.post(
    '/refresh',
    limiters.refresh,
    validateMiddleware({ body: refreshSchema }),
    asyncErrorWrapper((req, res, next) => authController.refresh(req, res, next))
  );

  router.post(
    '/logout',
    validateMiddleware({ body: refreshSchema }),
    asyncErrorWrapper((req, res, next) => authController.logout(req, res, next))
  );

  router.get(
    '/me',
    authMiddleware,
    asyncErrorWrapper((req, res, next) => authController.me(req, res, next))
  );

  router.post(
    '/password/forgot',
    limiters.forgotPassword,
    validateMiddleware({ body: forgotPasswordSchema }),
    asyncErrorWrapper((req, res, next) => authController.forgotPassword(req, res, next))
  );

  router.post(
    '/password/reset',
    limiters.resetPassword,
    validateMiddleware({ body: resetPasswordSchema }),
    asyncErrorWrapper((req, res, next) => authController.resetPassword(req, res, next))
  );

  return router;
}
