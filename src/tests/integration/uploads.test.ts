import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { UploadedAsset, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { UploadService } from '../../services/uploadService';
import { UploadController } from '../../controllers/UploadController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type { UploadStore } from '../../repositories/UploadRepository';

function makeUploadsApp() {
  const secret = 'a'.repeat(40);
  const users: Record<string, User> = {
    customer: {
      id: randomUUID(),
      name: 'Customer One',
      username: null,
      googleSub: null,
      emailVerifiedAt: null,
      phone: '+919876543210',
      email: null,
      role: 'customer',
      passwordHash: null,
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    staff: {
      id: randomUUID(),
      name: 'Staff One',
      username: null,
      googleSub: null,
      emailVerifiedAt: null,
      phone: null,
      email: 'staff@vardhman.test',
      role: 'staff',
      passwordHash: 'hash',
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    admin: {
      id: randomUUID(),
      name: 'Admin One',
      username: null,
      googleSub: null,
      emailVerifiedAt: null,
      phone: null,
      email: 'admin@vardhman.test',
      role: 'admin',
      passwordHash: 'hash',
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  };

  const assets: UploadedAsset[] = [];
  const uploadStore: UploadStore = {
    create: async (input) => {
      const row: UploadedAsset = {
        id: randomUUID(),
        ...input,
        attachedAt: null,
        deletedAt: null,
        createdAt: new Date(),
      };
      assets.push(row);
      return row;
    },
    markAttachedByUrl: async () => undefined,
    findOrphanedBefore: async () => [],
    markDeleted: async () => undefined,
  };

  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/vardhman',
    CORS_ORIGINS: 'https://shop.vardhman.test',
    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    OTP_HASH_SECRET: 'c'.repeat(40),
  });

  const authMiddleware = createAuthMiddleware(secret, {
    findActiveById: async (id) => Object.values(users).find((u) => u.id === id) ?? null,
  });

  const fakeObjects = new Map<string, { body: Buffer; contentType: string }>();
  const uploadService = new UploadService(uploadStore, {
    createPresignedUpload: vi.fn(async (req) => ({
      uploadUrl: `https://r2.test/put/${req.objectKey}`,
      fileUrl: `https://cdn.test/${req.objectKey}`,
    })),
    deleteObject: vi.fn(async () => undefined),
    getObject: vi.fn(async (key) => fakeObjects.get(key) ?? null),
  });
  const uploadController = new UploadController(uploadService);
  const healthController = new HealthController(
    new HealthService({ ping: vi.fn().mockResolvedValue(true) })
  );

  const app = createApp(config, { healthController, authMiddleware, uploadController });

  const tokenFor = (role: 'customer' | 'staff' | 'admin') =>
    signAccessToken(users[role].id, role, secret, 900);

  return { app, assets, fakeObjects, tokenFor };
}

describe('Module 3 Uploads HTTP integration', () => {
  it('returns 401 when unauthenticated and 403 for customer role', async () => {
    const { app, tokenFor } = makeUploadsApp();
    const payload = { folder: 'products', contentType: 'image/jpeg', sizeBytes: 100_000 };

    const unauth = await request(app).post('/api/v1/admin/uploads/presign').send(payload);
    expect(unauth.status).toBe(401);
    expect(unauth.body.code).toBe('UNAUTHENTICATED');

    const cust = await request(app)
      .post('/api/v1/admin/uploads/presign')
      .set('Authorization', `Bearer ${tokenFor('customer')}`)
      .send(payload);
    expect(cust.status).toBe(403);
    expect(cust.body.code).toBe('FORBIDDEN');
  });

  it('allows staff and admin to presign valid images with bare JSON response', async () => {
    const { app, assets, tokenFor } = makeUploadsApp();

    for (const role of ['staff', 'admin'] as const) {
      const res = await request(app)
        .post('/api/v1/admin/uploads/presign')
        .set('Authorization', `Bearer ${tokenFor(role)}`)
        .send({ folder: 'schools', contentType: 'image/png', sizeBytes: 500_000 });

      expect(res.status).toBe(200);
      expect(res.body.data).toBeUndefined();
      expect(res.body.objectKey).toMatch(/^schools\/[0-9a-f-]{36}\.png$/);
      expect(res.body.uploadUrl).toContain(res.body.objectKey);
      expect(res.body.expiresInSec).toBe(300);
    }
    expect(assets).toHaveLength(2);
  });

  it('rejects SVG, PDF, oversized logos (>2MB), oversized photos (>5MB), and bad folder', async () => {
    const { app, tokenFor } = makeUploadsApp();
    const auth = `Bearer ${tokenFor('admin')}`;

    const badPayloads = [
      { folder: 'schools', contentType: 'image/svg+xml', sizeBytes: 1000 },
      { folder: 'products', contentType: 'application/pdf', sizeBytes: 1000 },
      { folder: 'schools', contentType: 'image/png', sizeBytes: 2 * 1024 * 1024 + 1 },
      { folder: 'products', contentType: 'image/jpeg', sizeBytes: 5 * 1024 * 1024 + 1 },
      { folder: 'products', contentType: 'image/jpeg', sizeBytes: 0 },
      { folder: 'avatars', contentType: 'image/jpeg', sizeBytes: 1000 },
    ];

    for (const payload of badPayloads) {
      const res = await request(app)
        .post('/api/v1/admin/uploads/presign')
        .set('Authorization', auth)
        .send(payload);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }
  });

  it('serves private bucket images safely via /uploads/files/:folder/:filename and rejects invalid keys', async () => {
    const { app, fakeObjects } = makeUploadsApp();
    const id = randomUUID();
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    fakeObjects.set(`products/${id}.png`, { body: pngBytes, contentType: 'image/png' });

    const ok = await request(app)
      .get(`/api/v1/uploads/files/products/${id}.png`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toBe('image/png');
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(ok.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(Buffer.compare(ok.body as Buffer, pngBytes)).toBe(0);

    // Invalid keys/extensions/folders -> 400
    expect((await request(app).get(`/api/v1/uploads/files/products/${id}.svg`)).status).toBe(400);
    expect((await request(app).get('/api/v1/uploads/files/products/not-a-uuid.png')).status).toBe(400);
    expect((await request(app).get(`/api/v1/uploads/files/secrets/${id}.png`)).status).toBe(400);

    // Missing valid key -> 404
    expect((await request(app).get(`/api/v1/uploads/files/products/${randomUUID()}.png`)).status).toBe(404);
  });
});
