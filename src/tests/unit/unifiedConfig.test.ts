import { describe, expect, it } from 'vitest';
import { loadConfig, parseCorsOrigins } from '../../config/unifiedConfig';

const BASE_ENV = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/vardhman',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  OTP_HASH_SECRET: 'c'.repeat(40),
};

describe('unifiedConfig', () => {
  it('loads valid development config with defaults', () => {
    const cfg = loadConfig({
      ...BASE_ENV,
      NODE_ENV: 'development',
      CORS_ORIGINS: 'http://localhost:3000/, http://localhost:8081 ',
    });

    expect(cfg.port).toBe(4000);
    expect(cfg.isProduction).toBe(false);
    expect(cfg.cors.origins).toEqual(['http://localhost:3000', 'http://localhost:8081']);
    expect(cfg.rateLimit.max).toBe(120);
    expect(cfg.auth.accessTokenTtlSec).toBe(15 * 60);
  });

  it('fails fast when DATABASE_URL is missing', () => {
    expect(() =>
      loadConfig({
        ...BASE_ENV,
        NODE_ENV: 'development',
        DATABASE_URL: '',
      })
    ).toThrow(/DATABASE_URL/);
  });

  it('fails fast when auth secrets are short or reused', () => {
    expect(() =>
      loadConfig({ ...BASE_ENV, JWT_ACCESS_SECRET: 'too-short' })
    ).toThrow(/JWT_ACCESS_SECRET/);

    expect(() =>
      loadConfig({ ...BASE_ENV, JWT_REFRESH_SECRET: BASE_ENV.JWT_ACCESS_SECRET })
    ).toThrow(/distinct/);
  });

  it('rejects wildcard CORS in production', () => {
    expect(() => parseCorsOrigins('*', 'production')).toThrow(/wildcard/);
  });

  it('requires at least one CORS origin in production', () => {
    expect(() =>
      loadConfig({
        ...BASE_ENV,
        NODE_ENV: 'production',
        CORS_ORIGINS: '',
      })
    ).toThrow(/CORS_ORIGINS/);
  });

  it('parses ENABLE_PHONE_OTP flag and comma-separated GOOGLE_CLIENT_ID list', () => {
    const defaults = loadConfig({ ...BASE_ENV, NODE_ENV: 'test' });
    expect(defaults.auth.enablePhoneOtp).toBe(true);
    expect(defaults.auth.googleClientIds).toEqual([]);

    const custom = loadConfig({
      ...BASE_ENV,
      NODE_ENV: 'test',
      ENABLE_PHONE_OTP: 'false',
      GOOGLE_CLIENT_ID: 'web-id.apps.googleusercontent.com, mobile-id.apps.googleusercontent.com ',
    });
    expect(custom.auth.enablePhoneOtp).toBe(false);
    expect(custom.auth.googleClientIds).toEqual([
      'web-id.apps.googleusercontent.com',
      'mobile-id.apps.googleusercontent.com',
    ]);
  });

  it('normalizes escaped newlines in FIREBASE_PRIVATE_KEY and parses SSE heartbeat', () => {
    const empty = loadConfig({ ...BASE_ENV, NODE_ENV: 'test' });
    expect(empty.notifications.pushConfigured).toBe(false);
    expect(empty.sse.heartbeatMs).toBe(25_000);

    const configured = loadConfig({
      ...BASE_ENV,
      NODE_ENV: 'test',
      FIREBASE_PROJECT_ID: 'proj-1',
      FIREBASE_CLIENT_EMAIL: 'svc@proj-1.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: 'line1\\nline2\\n',
      ORDER_SSE_HEARTBEAT_MS: '15000',
    });
    expect(configured.notifications.pushConfigured).toBe(true);
    expect(configured.notifications.firebasePrivateKey).toBe('line1\nline2\n');
    expect(configured.sse.heartbeatMs).toBe(15_000);
  });
});
