import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { z } from 'zod';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { validateMiddleware } from '../../middleware/validateMiddleware';
import { asyncErrorWrapper } from '../../utils/asyncErrorWrapper';
import { errorMiddleware } from '../../middleware/errorMiddleware';

function makeTestApp(dbUp: boolean, corsOrigins = 'https://shop.vardhman.test') {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/vardhman',
    CORS_ORIGINS: corsOrigins,
    JWT_ACCESS_SECRET: 'a'.repeat(40),
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    OTP_HASH_SECRET: 'c'.repeat(40),
  });
  const healthService = new HealthService({ ping: vi.fn().mockResolvedValue(dbUp) });
  const healthController = new HealthController(healthService);
  return createApp(config, { healthController });
}

describe('Module 1 HTTP integration', () => {
  it('GET /api/v1/health returns bare 200 JSON and X-Request-Id when DB is up', async () => {
    const app = makeTestApp(true);
    const res = await request(app).get('/api/v1/health').set('Origin', 'https://shop.vardhman.test');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.db).toBe('up');
    expect(res.body.data).toBeUndefined();
    expect(res.body.items).toBeUndefined();
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.headers['access-control-allow-origin']).toBe('https://shop.vardhman.test');
    expect(res.headers['access-control-expose-headers']).toContain('X-Total-Count');
  });

  it('GET /api/v1/health returns 503 when DB is down', async () => {
    const app = makeTestApp(false);
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.db).toBe('down');
  });

  it('rejects disallowed CORS origin with 403 error envelope', async () => {
    const app = makeTestApp(true);
    const res = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      code: 'FORBIDDEN',
      message: 'Origin not allowed by CORS',
      details: [],
    });
  });

  it('returns normalized 404 envelope for unknown routes', async () => {
    const app = makeTestApp(true);
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
    expect(Array.isArray(res.body.details)).toBe(true);
  });

  it('does not leak stack traces on unhandled errors', async () => {
    const express = await import('express');
    const app = express.default();
    app.get(
      '/boom',
      asyncErrorWrapper(async () => {
        throw new Error('secret database password leaked');
      })
    );
    app.use(errorMiddleware);

    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
      details: [],
    });
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(JSON.stringify(res.body)).not.toContain('stack');
  });

  it('validateMiddleware returns 400 VALIDATION_ERROR on invalid query', async () => {
    const express = await import('express');
    const app = express.default();
    app.get(
      '/items',
      validateMiddleware({ query: z.object({ page: z.coerce.number().int().min(1) }) }),
      (_req, res) => {
        res.json([]);
      }
    );
    app.use(errorMiddleware);

    const res = await request(app).get('/items?page=0');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.details[0].field).toBe('query.page');
  });
});
