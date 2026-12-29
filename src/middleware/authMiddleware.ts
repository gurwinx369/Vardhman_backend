import type { RequestHandler } from 'express';
import { AppError } from '../utils/AppError';
import { verifyAccessToken } from '../utils/jwt';
import { ACCESS_COOKIE_NAME } from '../utils/cookies';
import { getInitials } from '../utils/crypto';
import type { AuthUserLookup } from '../repositories/AuthRepository';

export function createAuthMiddleware(
  accessSecret: string,
  userLookup: AuthUserLookup
): RequestHandler {
  return async (req, _res, next) => {
    try {
      let token: string | undefined;
      let authSource: 'bearer' | 'cookie' = 'bearer';

      const authHeader = req.header('authorization');
      if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
        token = authHeader.slice(7).trim();
        authSource = 'bearer';
      } else if (typeof req.cookies?.[ACCESS_COOKIE_NAME] === 'string') {
        token = req.cookies[ACCESS_COOKIE_NAME];
        authSource = 'cookie';
      }

      if (!token) {
        return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
      }

      const payload = verifyAccessToken(token, accessSecret);
      if (!payload) {
        return next(new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired access token'));
      }

      const user = await userLookup.findActiveById(payload.sub);
      if (!user || !user.active) {
        return next(new AppError(401, 'UNAUTHENTICATED', 'Session is no longer active'));
      }

      req.auth = {
        authSource,
        user: {
          id: user.id,
          name: user.name,
          username: user.username ?? null,
          initials: getInitials(user.name),
          role: user.role,
          email: user.email,
          phone: user.phone,
        },
      };

      return next();
    } catch (err) {
      return next(err);
    }
  };
}
