import { rateLimit } from 'express-rate-limit';
import type { RequestHandler } from 'express';

function makeAuthLimiter(windowMs: number, limit: number, disabled: boolean): RequestHandler {
  if (disabled) {
    return (_req, _res, next) => next();
  }
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler(_req, res) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        message: 'Too many attempts, please try again later',
        details: [],
      });
    },
  });
}

export function createAuthRateLimiters(isTest: boolean) {
  return {
    otpRequest: makeAuthLimiter(60 * 60 * 1000, 5, isTest),
    otpVerify: makeAuthLimiter(15 * 60 * 1000, 10, isTest),
    login: makeAuthLimiter(15 * 60 * 1000, 10, isTest),
    register: makeAuthLimiter(60 * 60 * 1000, 10, isTest),
    customerLogin: makeAuthLimiter(15 * 60 * 1000, 10, isTest),
    googleLogin: makeAuthLimiter(15 * 60 * 1000, 20, isTest),
    refresh: makeAuthLimiter(15 * 60 * 1000, 30, isTest),
    forgotPassword: makeAuthLimiter(60 * 60 * 1000, 5, isTest),
    resetPassword: makeAuthLimiter(15 * 60 * 1000, 10, isTest),
  };
}

export function createUploadRateLimiter(isTest: boolean): RequestHandler {
  return makeAuthLimiter(60 * 1000, 30, isTest);
}

export function createCheckoutRateLimiter(isTest: boolean): RequestHandler {
  return makeAuthLimiter(60 * 1000, 20, isTest);
}

export function createPaymentVerifyRateLimiter(isTest: boolean): RequestHandler {
  return makeAuthLimiter(60 * 1000, 20, isTest);
}

export function createPaymentWebhookRateLimiter(isTest: boolean): RequestHandler {
  return makeAuthLimiter(60 * 1000, 120, isTest);
}

export function createRefundRateLimiter(isTest: boolean): RequestHandler {
  return makeAuthLimiter(60 * 1000, 10, isTest);
}
