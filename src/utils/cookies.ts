import type { Response } from 'express';
import { generateOpaqueToken } from './crypto';

export const ACCESS_COOKIE_NAME = 'vsu_access';
export const REFRESH_COOKIE_NAME = 'vsu_refresh';
export const CSRF_COOKIE_NAME = 'vsu_csrf';

export interface CookieSettings {
  isProduction: boolean;
  accessTokenTtlSec: number;
  refreshTokenTtlMs: number;
}

export function setAuthCookies(
  res: Response,
  accessToken: string,
  refreshToken: string,
  settings: CookieSettings
): string {
  const csrfToken = generateOpaqueToken(24);
  const base = {
    secure: settings.isProduction,
    sameSite: 'lax' as const,
    path: '/',
  };

  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    ...base,
    httpOnly: true,
    maxAge: settings.accessTokenTtlSec * 1000,
  });

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...base,
    httpOnly: true,
    maxAge: settings.refreshTokenTtlMs,
    path: '/api/v1/auth',
  });

  // Readable by storefront JS to echo in X-CSRF-Token header
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    ...base,
    httpOnly: false,
    maxAge: settings.refreshTokenTtlMs,
  });

  return csrfToken;
}

export function clearAuthCookies(res: Response, isProduction: boolean): void {
  const base = { secure: isProduction, sameSite: 'lax' as const, path: '/' };
  res.clearCookie(ACCESS_COOKIE_NAME, { ...base, httpOnly: true });
  res.clearCookie(REFRESH_COOKIE_NAME, { ...base, httpOnly: true, path: '/api/v1/auth' });
  res.clearCookie(CSRF_COOKIE_NAME, { ...base, httpOnly: false });
}
