import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { OtpCode, PasswordResetToken, Session, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { AuthService } from '../../services/authService';
import { AuthController } from '../../controllers/AuthController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { requireRole } from '../../middleware/roleMiddleware';
import type { AuthStore } from '../../repositories/AuthRepository';
import { hashPassword } from '../../utils/crypto';

async function makeAuthApp() {
  const users: User[] = [
    {
      id: randomUUID(),
      name: 'Sam Admin',
      email: 'sam@vardhman.test',
      phone: null,
      role: 'admin',
      passwordHash: await hashPassword('AdminPass!123'),
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  const otps: OtpCode[] = [];
  const sessions: Session[] = [];
  const resets: PasswordResetToken[] = [];
  let lastOtp = '';

  const store: AuthStore = {
    findActiveById: async (id) => users.find((u) => u.id === id) ?? null,
    findUserByEmail: async (email) => users.find((u) => u.email === email) ?? null,
    findUserByPhone: async (phone) => users.find((u) => u.phone === phone) ?? null,
    createCustomerUser: async (phone, name) => {
      const u: User = {
        id: randomUUID(),
        name,
        phone,
        email: null,
        role: 'customer',
        passwordHash: null,
        active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      users.push(u);
      return u;
    },
    getLatestOtp: async (phone) => otps.filter((o) => o.phone === phone).at(-1) ?? null,
    createOtp: async (phone, codeHash, expiresAt) => {
      const o: OtpCode = { id: randomUUID(), phone, codeHash, expiresAt, attempts: 0, consumedAt: null, createdAt: new Date() };
      otps.push(o);
      return o;
    },
    incrementOtpAttempts: async (id) => {
      const o = otps.find((r) => r.id === id)!;
      o.attempts += 1;
      return o;
    },
    consumeOtp: async (id) => {
      otps.find((r) => r.id === id)!.consumedAt = new Date();
    },
    createSession: async (userId, refreshTokenHash, expiresAt) => {
      const s: Session = { id: randomUUID(), userId, refreshTokenHash, expiresAt, revokedAt: null, createdAt: new Date() };
      sessions.push(s);
      return s;
    },
    findSessionByTokenHash: async (hash) => {
      const s = sessions.find((r) => r.refreshTokenHash === hash);
      return s ? { ...s, user: users.find((u) => u.id === s.userId)! } : null;
    },
    rotateSession: async (oldId, userId, newHash, newExp) => {
      sessions.find((r) => r.id === oldId)!.revokedAt = new Date();
      const s: Session = { id: randomUUID(), userId, refreshTokenHash: newHash, expiresAt: newExp, revokedAt: null, createdAt: new Date() };
      sessions.push(s);
      return s;
    },
    revokeSessionByTokenHash: async (hash) => {
      const s = sessions.find((r) => r.refreshTokenHash === hash && !r.revokedAt);
      if (s) s.revokedAt = new Date();
    },
    revokeAllUserSessions: async (userId) => {
      sessions.filter((s) => s.userId === userId && !s.revokedAt).forEach((s) => (s.revokedAt = new Date()));
    },
    createPasswordResetToken: async (userId, tokenHash, expiresAt) => {
      const r: PasswordResetToken = { id: randomUUID(), userId, tokenHash, expiresAt, usedAt: null, createdAt: new Date() };
      resets.push(r);
      return r;
    },
    findPasswordResetToken: async (hash) => {
      const r = resets.find((x) => x.tokenHash === hash);
      return r ? { ...r, user: users.find((u) => u.id === r.userId)! } : null;
    },
    completePasswordReset: async (tokenId, userId, passwordHash) => {
      resets.find((x) => x.id === tokenId)!.usedAt = new Date();
      users.find((u) => u.id === userId)!.passwordHash = passwordHash;
      sessions.filter((s) => s.userId === userId && !s.revokedAt).forEach((s) => (s.revokedAt = new Date()));
    },
  };

  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/vardhman',
    CORS_ORIGINS: 'https://shop.vardhman.test',
    JWT_ACCESS_SECRET: 'a'.repeat(40),
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    OTP_HASH_SECRET: 'c'.repeat(40),
  });

  const authService = new AuthService(
    store,
    { sendOtp: async (_phone, code) => { lastOtp = code; } },
    { sendPasswordReset: async () => undefined },
    config.auth
  );
  const authController = new AuthController(authService, {
    isProduction: false,
    accessTokenTtlSec: config.auth.accessTokenTtlSec,
    refreshTokenTtlMs: config.auth.refreshTokenTtlMs,
  });
  const authMiddleware = createAuthMiddleware(config.auth.jwtAccessSecret, store);
  const healthController = new HealthController(
    new HealthService({ ping: vi.fn().mockResolvedValue(true) })
  );

  const app = createApp(config, { healthController, authController, authMiddleware });
  const { errorMiddleware } = await import('../../middleware/errorMiddleware');
  const express = await import('express');
  const rbacApp = express.default();
  rbacApp.get('/admin-check', authMiddleware, requireRole('staff', 'admin'), (_req, res) => {
    res.json({ ok: true });
  });
  rbacApp.use(errorMiddleware);

  return { app, rbacApp, getLastOtp: () => lastOtp };
}

describe('Module 2 Auth HTTP integration', () => {
  it('supports mobile login -> /me -> refresh -> logout without leaking hashes', async () => {
    const { app } = await makeAuthApp();

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'sam@vardhman.test', password: 'AdminPass!123' });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeTruthy();
    expect(loginRes.body.refreshToken).toBeTruthy();
    expect(loginRes.body.user).toMatchObject({ name: 'Sam Admin', initials: 'SA', role: 'admin' });
    expect(JSON.stringify(loginRes.body)).not.toContain('passwordHash');

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.role).toBe('admin');

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: loginRes.body.refreshToken });
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.refreshToken).not.toBe(loginRes.body.refreshToken);

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .send({ refreshToken: refreshRes.body.refreshToken });
    expect(logoutRes.status).toBe(204);
  });

  it('enforces web httpOnly cookies and CSRF token on cookie mutations', async () => {
    const { app } = await makeAuthApp();

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Client-Type', 'web')
      .send({ email: 'sam@vardhman.test', password: 'AdminPass!123' });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeUndefined();
    expect(loginRes.body.csrfToken).toBeTruthy();
    const cookies = loginRes.headers['set-cookie'] as unknown as string[];
    expect(cookies.some((c) => c.startsWith('vsu_access=') && c.includes('HttpOnly'))).toBe(true);

    // Missing CSRF header -> 403
    const blocked = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookies);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('FORBIDDEN');

    // Valid CSRF header -> 204
    const allowed = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookies)
      .set('X-CSRF-Token', loginRes.body.csrfToken);
    expect(allowed.status).toBe(204);
  });

  it('blocks customer role on admin routes with 403 FORBIDDEN', async () => {
    const { app, rbacApp, getLastOtp } = await makeAuthApp();

    await request(app).post('/api/v1/auth/otp/request').send({ phone: '9876543210' });
    const verifyRes = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ phone: '9876543210', code: getLastOtp(), name: 'Parent Buyer' });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.user.role).toBe('customer');

    const unauth = await request(rbacApp).get('/admin-check');
    expect(unauth.status).toBe(401);

    const customerTry = await request(rbacApp)
      .get('/admin-check')
      .set('Authorization', `Bearer ${verifyRes.body.token}`);
    expect(customerTry.status).toBe(403);
  });

  it('returns generic 200 for /password/forgot on unknown email', async () => {
    const { app } = await makeAuthApp();
    const res = await request(app)
      .post('/api/v1/auth/password/forgot')
      .send({ email: 'unknown@vardhman.test' });

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/If an eligible account/);
  });
});
