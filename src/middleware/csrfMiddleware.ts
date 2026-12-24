import type { RequestHandler } from 'express';
import { AppError } from '../utils/AppError';
import { CSRF_COOKIE_NAME } from '../utils/cookies';
import { safeEqualHex } from '../utils/crypto';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Double-submit CSRF protection for state-changing requests authenticated via web cookies.
 * Mobile Bearer-token requests are immune to CSRF and skip this check.
 */
export const csrfMiddleware: RequestHandler = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();

  // Bearer-authenticated API calls are not cookie-ambient
  const authHeader = req.header('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return next();
  }

  // Only enforce when a session cookie is present
  const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME];
  const hasSessionCookie =
    typeof req.cookies?.vsu_access === 'string' || typeof req.cookies?.vsu_refresh === 'string';
  if (!hasSessionCookie) return next();

  const csrfHeader = req.header('x-csrf-token');
  if (
    typeof csrfCookie !== 'string' ||
    typeof csrfHeader !== 'string' ||
    !csrfCookie ||
    !safeEqualHex(csrfCookie, csrfHeader)
  ) {
    return next(new AppError(403, 'FORBIDDEN', 'Invalid or missing CSRF token'));
  }

  return next();
};
