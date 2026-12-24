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
});
