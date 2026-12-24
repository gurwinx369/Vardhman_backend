import jwt, { type JwtPayload } from 'jsonwebtoken';
import type { UserRole } from '../types/auth';

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  typ: 'access';
}

export function signAccessToken(
  userId: string,
  role: UserRole,
  secret: string,
  expiresInSec: number
): string {
  const payload: AccessTokenPayload = { sub: userId, role, typ: 'access' };
  return jwt.sign(payload, secret, {
    algorithm: 'HS256',
    expiresIn: expiresInSec,
  });
}

export function verifyAccessToken(token: string, secret: string): AccessTokenPayload | null {
  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: ['HS256'],
    }) as JwtPayload;

    if (
      typeof decoded.sub !== 'string' ||
      decoded.typ !== 'access' ||
      (decoded.role !== 'customer' && decoded.role !== 'staff' && decoded.role !== 'admin')
    ) {
      return null;
    }

    return {
      sub: decoded.sub,
      role: decoded.role,
      typ: 'access',
    };
  } catch {
    return null;
  }
}
