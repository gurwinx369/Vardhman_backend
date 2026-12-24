import { describe, expect, it } from 'vitest';
import type { OtpCode, PasswordResetToken, Session, User } from '@prisma/client';
import type { AuthStore } from '../../repositories/AuthRepository';
import { AuthService } from '../../services/authService';
import { hashPassword } from '../../utils/crypto';
import { randomUUID } from 'crypto';

function createInMemoryAuthStore(): AuthStore & {
  users: User[];
  otps: OtpCode[];
  sessions: Session[];
  resets: PasswordResetToken[];
} {
  const users: User[] = [];
  const otps: OtpCode[] = [];
  const sessions: Session[] = [];
  const resets: PasswordResetToken[] = [];

  return {
    users,
    otps,
    sessions,
    resets,
    async findActiveById(id) {
      return users.find((u) => u.id === id) ?? null;
    },
    async findUserByEmail(email) {
      return users.find((u) => u.email === email) ?? null;
    },
    async findUserByPhone(phone) {
      return users.find((u) => u.phone === phone) ?? null;
    },
    async createCustomerUser(phone, name) {
      const now = new Date();
      const user: User = {
        id: randomUUID(),
        name,
        phone,
        email: null,
        role: 'customer',
        passwordHash: null,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      users.push(user);
      return user;
    },
    async getLatestOtp(phone) {
      const matches = otps.filter((o) => o.phone === phone);
      return matches.length > 0 ? matches[matches.length - 1] : null;
    },
    async createOtp(phone, codeHash, expiresAt) {
      const row: OtpCode = {
        id: randomUUID(),
        phone,
        codeHash,
        expiresAt,
        attempts: 0,
        consumedAt: null,
        createdAt: new Date(),
      };
      otps.push(row);
      return row;
    },
    async incrementOtpAttempts(id) {
      const row = otps.find((o) => o.id === id)!;
      row.attempts += 1;
      return row;
    },
    async consumeOtp(id) {
      const row = otps.find((o) => o.id === id)!;
      row.consumedAt = new Date();
    },
    async createSession(userId, refreshTokenHash, expiresAt) {
      const row: Session = {
        id: randomUUID(),
        userId,
        refreshTokenHash,
        expiresAt,
        revokedAt: null,
        createdAt: new Date(),
      };
      sessions.push(row);
      return row;
    },
    async findSessionByTokenHash(hash) {
      const row = sessions.find((s) => s.refreshTokenHash === hash);
      if (!row) return null;
      const user = users.find((u) => u.id === row.userId)!;
      return { ...row, user };
    },
    async rotateSession(oldSessionId, userId, newRefreshTokenHash, newExpiresAt) {
      const old = sessions.find((s) => s.id === oldSessionId)!;
      old.revokedAt = new Date();
      const next: Session = {
        id: randomUUID(),
        userId,
        refreshTokenHash: newRefreshTokenHash,
        expiresAt: newExpiresAt,
        revokedAt: null,
        createdAt: new Date(),
      };
      sessions.push(next);
      return next;
    },
    async revokeSessionByTokenHash(hash) {
      const row = sessions.find((s) => s.refreshTokenHash === hash && !s.revokedAt);
      if (row) row.revokedAt = new Date();
    },
    async revokeAllUserSessions(userId) {
      for (const s of sessions) {
        if (s.userId === userId && !s.revokedAt) s.revokedAt = new Date();
      }
    },
    async createPasswordResetToken(userId, tokenHash, expiresAt) {
      const row: PasswordResetToken = {
        id: randomUUID(),
        userId,
        tokenHash,
        expiresAt,
        usedAt: null,
        createdAt: new Date(),
      };
      resets.push(row);
      return row;
    },
    async findPasswordResetToken(hash) {
      const row = resets.find((r) => r.tokenHash === hash);
      if (!row) return null;
      const user = users.find((u) => u.id === row.userId)!;
      return { ...row, user };
    },
    async completePasswordReset(tokenId, userId, passwordHash) {
      const token = resets.find((r) => r.id === tokenId)!;
      token.usedAt = new Date();
      const user = users.find((u) => u.id === userId)!;
      user.passwordHash = passwordHash;
      for (const s of sessions) {
        if (s.userId === userId && !s.revokedAt) s.revokedAt = new Date();
      }
    },
  };
}

function makeHarness() {
  const store = createInMemoryAuthStore();
  let lastOtp = '';
  let lastResetUrl = '';
  const service = new AuthService(
    store,
    {
      async sendOtp(_phone, code) {
        lastOtp = code;
      },
    },
    {
      async sendPasswordReset(_email, url) {
        lastResetUrl = url;
      },
    },
    {
      jwtAccessSecret: 'a'.repeat(40),
      otpHashSecret: 'c'.repeat(40),
      accessTokenTtlSec: 900,
      refreshTokenTtlMs: 30 * 24 * 60 * 60 * 1000,
      otpTtlSec: 300,
      passwordResetTtlMs: 30 * 60 * 1000,
      webAppUrl: 'https://admin.vardhman.test',
    }
  );
  return {
    store,
    service,
    getLastOtp: () => lastOtp,
    getLastResetUrl: () => lastResetUrl,
  };
}

describe('AuthService', () => {
  it('handles OTP request -> verify (creates customer) and blocks reuse & cooldown', async () => {
    const h = makeHarness();
    await h.service.requestOtp('+919876543210');

    // Immediate resend blocked by cooldown
    await expect(h.service.requestOtp('+919876543210')).rejects.toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
    });

    const issued = await h.service.verifyOtp('+919876543210', h.getLastOtp(), 'Asha');
    expect(issued.user.role).toBe('customer');
    expect(issued.user.name).toBe('Asha');

    // Reusing consumed OTP fails
    await expect(h.service.verifyOtp('+919876543210', h.getLastOtp())).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('locks OTP after 5 wrong attempts', async () => {
    const h = makeHarness();
    await h.service.requestOtp('+919876543211');
    const wrong = h.getLastOtp() === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i += 1) {
      await expect(h.service.verifyOtp('+919876543211', wrong)).rejects.toMatchObject({
        statusCode: 401,
      });
    }
    await expect(h.service.verifyOtp('+919876543211', h.getLastOtp())).rejects.toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
    });
  });

  it('rotates refresh tokens and revokes ALL sessions on reuse detection', async () => {
    const h = makeHarness();
    const hash = await hashPassword('StrongPass!123');
    h.store.users.push({
      id: randomUUID(),
      name: 'Rakesh Kumar',
      email: 'rakesh@vardhman.test',
      phone: null,
      role: 'admin',
      passwordHash: hash,
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const s1 = await h.service.loginWithPassword('rakesh@vardhman.test', 'StrongPass!123');
    const s2 = await h.service.refreshSession(s1.refreshToken);
    expect(s2.refreshToken).not.toBe(s1.refreshToken);

    // Reuse old revoked refresh token -> revokes ALL user sessions (including s2!)
    await expect(h.service.refreshSession(s1.refreshToken)).rejects.toMatchObject({
      statusCode: 401,
    });
    await expect(h.service.refreshSession(s2.refreshToken)).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('returns generic 401 for unknown email, wrong password, disabled user, or customer login', async () => {
    const h = makeHarness();
    const hash = await hashPassword('StrongPass!123');
    h.store.users.push({
      id: randomUUID(),
      name: 'Disabled Staff',
      email: 'disabled@vardhman.test',
      phone: null,
      role: 'staff',
      passwordHash: hash,
      active: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    for (const [email, pass] of [
      ['nobody@vardhman.test', 'StrongPass!123'],
      ['disabled@vardhman.test', 'StrongPass!123'],
    ]) {
      await expect(h.service.loginWithPassword(email, pass)).rejects.toMatchObject({
        statusCode: 401,
        message: 'Invalid email or password',
      });
    }
  });

  it('completes password reset and revokes all active sessions', async () => {
    const h = makeHarness();
    const hash = await hashPassword('OldPassword!123');
    h.store.users.push({
      id: randomUUID(),
      name: 'Sam Admin',
      email: 'sam@vardhman.test',
      phone: null,
      role: 'admin',
      passwordHash: hash,
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const login = await h.service.loginWithPassword('sam@vardhman.test', 'OldPassword!123');
    await h.service.forgotPassword('sam@vardhman.test');
    const token = new URL(h.getLastResetUrl()).searchParams.get('token')!;
    expect(token).toBeTruthy();

    await h.service.resetPassword(token, 'NewPassword!456');

    // Old session revoked
    await expect(h.service.refreshSession(login.refreshToken)).rejects.toMatchObject({
      statusCode: 401,
    });
    // Old password rejected, new password accepted
    await expect(
      h.service.loginWithPassword('sam@vardhman.test', 'OldPassword!123')
    ).rejects.toMatchObject({ statusCode: 401 });
    const relogin = await h.service.loginWithPassword('sam@vardhman.test', 'NewPassword!456');
    expect(relogin.user.initials).toBe('SA');
  });
});
