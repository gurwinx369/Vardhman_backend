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
    async findUserByUsername(username) {
      return users.find((u) => u.username === username) ?? null;
    },
    async findUserByPhone(phone) {
      return users.find((u) => u.phone === phone) ?? null;
    },
    async findUserByGoogleSub(googleSub) {
      return users.find((u) => u.googleSub === googleSub) ?? null;
    },
    async createCustomerUser(phone, name) {
      const now = new Date();
      const user: User = {
        id: randomUUID(),
        name,
        username: null,
        phone,
        email: null,
        googleSub: null,
        emailVerifiedAt: null,
        role: 'customer',
        passwordHash: null,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      users.push(user);
      return user;
    },
    async createEmailCustomerUser(input) {
      const now = new Date();
      const user: User = {
        id: randomUUID(),
        name: input.name,
        username: null,
        phone: input.phone ?? null,
        email: input.email,
        googleSub: null,
        emailVerifiedAt: null,
        role: 'customer',
        passwordHash: input.passwordHash,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      users.push(user);
      return user;
    },
    async createGoogleCustomerUser(input) {
      const now = new Date();
      const user: User = {
        id: randomUUID(),
        name: input.name,
        username: null,
        phone: null,
        email: input.email,
        googleSub: input.googleSub,
        emailVerifiedAt: now,
        role: 'customer',
        passwordHash: null,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      users.push(user);
      return user;
    },
    async linkGoogleSub(userId, googleSub, clearUnverifiedPassword) {
      const user = users.find((u) => u.id === userId)!;
      user.googleSub = googleSub;
      user.emailVerifiedAt = new Date();
      if (clearUnverifiedPassword) user.passwordHash = null;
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

function makeHarness(googleVerifier?: import('../../services/googleTokenVerifier').GoogleTokenVerifier) {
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
      enablePhoneOtp: true,
      googleClientIds: googleVerifier ? ['web-client.apps.googleusercontent.com'] : [],
    },
    googleVerifier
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
      username: 'rakesh',
      email: 'rakesh@vardhman.test',
      googleSub: null,
      emailVerifiedAt: null,
      phone: null,
      role: 'admin',
      passwordHash: hash,
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const s1 = await h.service.loginWithPassword('rakesh', 'StrongPass!123');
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

  it('returns generic 401 for unknown username, wrong password, disabled user, or customer login', async () => {
    const h = makeHarness();
    const hash = await hashPassword('StrongPass!123');
    h.store.users.push(
      {
        id: randomUUID(),
        name: 'Disabled Staff',
        username: 'disabled_staff',
        email: 'disabled@vardhman.test',
        googleSub: null,
        emailVerifiedAt: null,
        phone: null,
        role: 'staff',
        passwordHash: hash,
        active: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: randomUUID(),
        name: 'Customer User',
        username: 'cust_user',
        email: null,
        googleSub: null,
        emailVerifiedAt: null,
        phone: '+919876500000',
        role: 'customer',
        passwordHash: hash,
        active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      }
    );

    for (const [username, pass] of [
      ['nobody', 'StrongPass!123'],
      ['disabled_staff', 'StrongPass!123'],
      ['cust_user', 'StrongPass!123'],
      ['disabled@vardhman.test', 'StrongPass!123'],
    ]) {
      await expect(h.service.loginWithPassword(username, pass)).rejects.toMatchObject({
        statusCode: 401,
        message: 'Invalid username or password',
      });
    }
  });

  it('completes password reset and revokes all active sessions', async () => {
    const h = makeHarness();
    const hash = await hashPassword('OldPassword!123');
    h.store.users.push({
      id: randomUUID(),
      name: 'Sam Admin',
      username: 'sam',
      email: 'sam@vardhman.test',
      googleSub: null,
      emailVerifiedAt: null,
      phone: null,
      role: 'admin',
      passwordHash: hash,
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const login = await h.service.loginWithPassword('sam', 'OldPassword!123');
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
      h.service.loginWithPassword('sam', 'OldPassword!123')
    ).rejects.toMatchObject({ statusCode: 401 });
    const relogin = await h.service.loginWithPassword('sam', 'NewPassword!456');
    expect(relogin.user.initials).toBe('SA');
    expect(relogin.user.username).toBe('sam');
  });

  it('registers email/password customers, rejects duplicates, and blocks staff/admin on customer login', async () => {
    const h = makeHarness();
    const reg = await h.service.registerCustomer({
      name: 'Priya Parent',
      email: 'PRIYA@Example.com',
      password: 'CustomerPass!123',
      phone: '+919876543299',
    });
    expect(reg.user.role).toBe('customer');
    expect(reg.user.email).toBe('priya@example.com');

    await expect(
      h.service.registerCustomer({
        name: 'Dup Email',
        email: 'priya@example.com',
        password: 'CustomerPass!123',
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });

    const logged = await h.service.loginCustomer('priya@example.com', 'CustomerPass!123');
    expect(logged.user.id).toBe(reg.user.id);

    // Admin account cannot use /auth/customer/login
    const hash = await hashPassword('AdminPass!123');
    h.store.users.push({
      id: randomUUID(),
      name: 'Admin',
      username: 'adm',
      email: 'adm@vardhman.test',
      googleSub: null,
      emailVerifiedAt: null,
      phone: null,
      role: 'admin',
      passwordHash: hash,
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await expect(
      h.service.loginCustomer('adm@vardhman.test', 'AdminPass!123')
    ).rejects.toMatchObject({ statusCode: 401, message: 'Invalid email or password' });

    // Customer password reset works via Resend email link
    await h.service.forgotPassword('priya@example.com');
    expect(h.getLastResetUrl()).toContain('token=');
  });

  it('handles Google login: creates customer, links & clears unverified password, blocks admin/staff email, and fails closed when unconfigured', async () => {
    const unconfigured = makeHarness();
    await expect(unconfigured.service.loginWithGoogle('x'.repeat(30))).rejects.toMatchObject({
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
    });

    let nextIdentity = {
      sub: 'google-sub-1',
      email: 'parent@gmail.com',
      name: 'Google Parent',
      emailVerified: true,
    };
    const h = makeHarness({
      async verifyIdToken() {
        return nextIdentity;
      },
    });

    // New customer via Google
    const g1 = await h.service.loginWithGoogle('valid-token-1234567890');
    expect(g1.user.role).toBe('customer');
    expect(g1.user.email).toBe('parent@gmail.com');

    // Returning googleSub signs into same account
    const g2 = await h.service.loginWithGoogle('valid-token-1234567890');
    expect(g2.user.id).toBe(g1.user.id);

    // Pre-hijack defense: unverified email/password customer linked via Google has password cleared + sessions revoked
    const pre = await h.service.registerCustomer({
      name: 'Victim Parent',
      email: 'victim@gmail.com',
      password: 'AttackerPassword!123',
    });
    nextIdentity = {
      sub: 'google-sub-victim',
      email: 'victim@gmail.com',
      name: 'Victim Parent',
      emailVerified: true,
    };
    const linked = await h.service.loginWithGoogle('valid-token-victim-123');
    expect(linked.user.id).toBe(pre.user.id);
    // Pre-existing session revoked and attacker password cleared
    await expect(h.service.refreshSession(pre.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      h.service.loginCustomer('victim@gmail.com', 'AttackerPassword!123')
    ).rejects.toMatchObject({ statusCode: 401 });

    // Staff/admin email hard-blocked with 403 FORBIDDEN
    h.store.users.push({
      id: randomUUID(),
      name: 'Staff User',
      username: 'staffuser',
      email: 'staff@gmail.com',
      googleSub: null,
      emailVerifiedAt: null,
      phone: null,
      role: 'staff',
      passwordHash: 'hash',
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    nextIdentity = {
      sub: 'google-sub-staff',
      email: 'staff@gmail.com',
      name: 'Staff User',
      emailVerified: true,
    };
    await expect(h.service.loginWithGoogle('valid-token-staff-123')).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  });
});
