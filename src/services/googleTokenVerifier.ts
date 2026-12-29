import { OAuth2Client } from 'google-auth-library';
import { Sentry } from '../instrument';
import { AppError } from '../utils/AppError';

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export interface GoogleTokenVerifier {
  verifyIdToken(idToken: string): Promise<GoogleIdentity>;
}

const VALID_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

export class GoogleAuthLibraryVerifier implements GoogleTokenVerifier {
  private readonly client: OAuth2Client;
  private readonly audiences: string[];

  constructor(googleClientIds: string[]) {
    if (googleClientIds.length === 0) {
      throw new Error('GoogleAuthLibraryVerifier requires at least one client ID');
    }
    this.audiences = googleClientIds;
    this.client = new OAuth2Client();
  }

  async verifyIdToken(idToken: string): Promise<GoogleIdentity> {
    try {
      const ticket = await this.client.verifyIdToken({
        idToken,
        audience: this.audiences,
      });
      const payload = ticket.getPayload();
      if (
        !payload ||
        !payload.sub ||
        !payload.email ||
        !payload.iss ||
        !VALID_ISSUERS.has(payload.iss) ||
        payload.email_verified !== true
      ) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or unverified Google account token');
      }

      const normalizedEmail = payload.email.trim().toLowerCase();
      const displayName = (payload.name || normalizedEmail.split('@')[0] || 'Customer')
        .trim()
        .slice(0, 100);

      return {
        sub: payload.sub,
        email: normalizedEmail,
        name: displayName,
        emailVerified: true,
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      const msg = err instanceof Error ? err.message : '';
      // Expected invalid/expired/audience token rejections stay 401 without noisy alerts
      if (
        /Token used too late|Wrong recipient|Invalid token|Wrong number of segments|Can't parse token|Signature|pem/i.test(
          msg
        )
      ) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired Google token');
      }
      Sentry.captureException(err);
      throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired Google token');
    }
  }
}
