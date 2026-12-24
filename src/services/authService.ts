import type { User } from '@prisma/client';
import type { AuthStore } from '../repositories/AuthRepository';
import type { EmailSender, OtpSender } from './senders';
import type { AuthUserSummary } from '../types/auth';
import { AppError } from '../utils/AppError';
import {
  generateOpaqueToken,
  generateOtpCode,
  getInitials,
  hashPassword,
  hashToken,
  hmacOtp,
  safeEqualHex,
  verifyPassword,
} from '../utils/crypto';
import { signAccessToken } from '../utils/jwt';

const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

export interface AuthServiceConfig {
  jwtAccessSecret: string;
  otpHashSecret: string;
  accessTokenTtlSec: number;
  refreshTokenTtlMs: number;
  otpTtlSec: number;
  passwordResetTtlMs: number;
  webAppUrl: string;
}

export interface SessionIssuedResult {
  accessToken: string;
  refreshToken: string;
  user: AuthUserSummary;
}

function toUserSummary(user: User): AuthUserSummary {
  return {
    id: user.id,
    name: user.name,
    initials: getInitials(user.name),
    role: user.role,
    ...(user.email ? { email: user.email } : {}),
    ...(user.phone ? { phone: user.phone } : {}),
  };
}

export class AuthService {
  constructor(
    private readonly authStore: AuthStore,
    private readonly otpSender: OtpSender,
    private readonly emailSender: EmailSender,
    private readonly config: AuthServiceConfig
  ) {}

  async requestOtp(phone: string): Promise<{ message: string; expiresInSec: number }> {
    const latest = await this.authStore.getLatestOtp(phone);
    if (latest) {
      const elapsed = Date.now() - latest.createdAt.getTime();
      if (elapsed < OTP_RESEND_COOLDOWN_MS) {
        throw new AppError(429, 'RATE_LIMITED', 'Please wait before requesting another OTP');
      }
    }

    const code = generateOtpCode();
    const codeHash = hmacOtp(phone, code, this.config.otpHashSecret);
    const expiresAt = new Date(Date.now() + this.config.otpTtlSec * 1000);

    await this.authStore.createOtp(phone, codeHash, expiresAt);
    await this.otpSender.sendOtp(phone, code);

    return {
      message: 'OTP sent if the phone number is valid',
      expiresInSec: this.config.otpTtlSec,
    };
  }

  async verifyOtp(phone: string, code: string, name?: string): Promise<SessionIssuedResult> {
    const otp = await this.authStore.getLatestOtp(phone);
    if (!otp || otp.consumedAt) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired OTP');
    }

    if (otp.expiresAt.getTime() < Date.now()) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired OTP');
    }

    if (otp.attempts >= OTP_MAX_ATTEMPTS) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many invalid OTP attempts. Request a new code.');
    }

    const expectedHash = hmacOtp(phone, code, this.config.otpHashSecret);
    if (!safeEqualHex(otp.codeHash, expectedHash)) {
      await this.authStore.incrementOtpAttempts(otp.id);
      throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired OTP');
    }

    await this.authStore.consumeOtp(otp.id);

    let user = await this.authStore.findUserByPhone(phone);
    if (!user) {
      user = await this.authStore.createCustomerUser(phone, name || 'Customer');
    }
    if (!user.active) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Account is disabled');
    }

    return this.issueNewSession(user);
  }

  async loginWithPassword(email: string, password: string): Promise<SessionIssuedResult> {
    const user = await this.authStore.findUserByEmail(email);
    // Generic error for unknown user, customer-without-password, inactive account, or bad password
    if (!user || !user.passwordHash || !user.active || user.role === 'customer') {
      throw new AppError(401, 'UNAUTHENTICATED', 'Invalid email or password');
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Invalid email or password');
    }

    return this.issueNewSession(user);
  }

  async refreshSession(rawRefreshToken: string): Promise<SessionIssuedResult> {
    if (!rawRefreshToken) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Refresh token required');
    }

    const tokenHash = hashToken(rawRefreshToken);
    const session = await this.authStore.findSessionByTokenHash(tokenHash);
    if (!session) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Invalid refresh token');
    }

    // Reuse detection: presenting an already-revoked token revokes all sessions for the user
    if (session.revokedAt) {
      await this.authStore.revokeAllUserSessions(session.userId);
      throw new AppError(401, 'UNAUTHENTICATED', 'Session revoked');
    }

    if (session.expiresAt.getTime() < Date.now() || !session.user.active) {
      await this.authStore.revokeSessionByTokenHash(tokenHash);
      throw new AppError(401, 'UNAUTHENTICATED', 'Session expired');
    }

    const nextRefreshToken = generateOpaqueToken(48);
    const nextRefreshHash = hashToken(nextRefreshToken);
    const nextExpiresAt = new Date(Date.now() + this.config.refreshTokenTtlMs);

    await this.authStore.rotateSession(
      session.id,
      session.userId,
      nextRefreshHash,
      nextExpiresAt
    );

    const accessToken = signAccessToken(
      session.user.id,
      session.user.role,
      this.config.jwtAccessSecret,
      this.config.accessTokenTtlSec
    );

    return {
      accessToken,
      refreshToken: nextRefreshToken,
      user: toUserSummary(session.user),
    };
  }

  async logout(rawRefreshToken?: string): Promise<void> {
    if (!rawRefreshToken) return;
    await this.authStore.revokeSessionByTokenHash(hashToken(rawRefreshToken));
  }

  async forgotPassword(email: string): Promise<{ message: string }> {
    const generic = {
      message: 'If an eligible account exists for that email, a reset link has been sent.',
    };

    const user = await this.authStore.findUserByEmail(email);
    if (!user || !user.active || user.role === 'customer') {
      return generic;
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + this.config.passwordResetTtlMs);

    await this.authStore.createPasswordResetToken(user.id, tokenHash, expiresAt);

    const baseUrl = this.config.webAppUrl || 'http://localhost:3000';
    const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await this.emailSender.sendPasswordReset(user.email!, resetUrl);

    return generic;
  }

  async resetPassword(rawToken: string, newPassword: string): Promise<{ message: string }> {
    const tokenHash = hashToken(rawToken);
    const record = await this.authStore.findPasswordResetToken(tokenHash);

    if (!record || record.usedAt || record.expiresAt.getTime() < Date.now() || !record.user.active) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid or expired reset token');
    }

    const passwordHash = await hashPassword(newPassword);
    await this.authStore.completePasswordReset(record.id, record.userId, passwordHash);

    return { message: 'Password updated. Please sign in again.' };
  }

  private async issueNewSession(user: User): Promise<SessionIssuedResult> {
    const refreshToken = generateOpaqueToken(48);
    const refreshTokenHash = hashToken(refreshToken);
    const expiresAt = new Date(Date.now() + this.config.refreshTokenTtlMs);

    await this.authStore.createSession(user.id, refreshTokenHash, expiresAt);

    const accessToken = signAccessToken(
      user.id,
      user.role,
      this.config.jwtAccessSecret,
      this.config.accessTokenTtlSec
    );

    return {
      accessToken,
      refreshToken,
      user: toUserSummary(user),
    };
  }
}
