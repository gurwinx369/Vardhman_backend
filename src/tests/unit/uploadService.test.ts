import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import type { UploadedAsset } from '@prisma/client';
import type { UploadStore } from '../../repositories/UploadRepository';
import { UploadService } from '../../services/uploadService';
import type { StorageProvider } from '../../services/storageProvider';

function createHarness() {
  const rows: UploadedAsset[] = [];
  const store: UploadStore = {
    async create(input) {
      const row: UploadedAsset = {
        id: randomUUID(),
        ...input,
        attachedAt: null,
        deletedAt: null,
        createdAt: new Date(),
      };
      rows.push(row);
      return row;
    },
    async markAttachedByUrl(url) {
      for (const r of rows) {
        if (r.url === url && !r.attachedAt && !r.deletedAt) r.attachedAt = new Date();
      }
    },
    async findOrphanedBefore(cutoff) {
      return rows.filter((r) => !r.attachedAt && !r.deletedAt && r.createdAt < cutoff);
    },
    async markDeleted(id) {
      const row = rows.find((r) => r.id === id);
      if (row) row.deletedAt = new Date();
    },
  };

  const storage: StorageProvider = {
    createPresignedUpload: vi.fn(async (req) => ({
      uploadUrl: `https://storage.test/put/${req.objectKey}`,
      fileUrl: `https://cdn.test/${req.objectKey}`,
    })),
    deleteObject: vi.fn(async () => undefined),
  };

  const service = new UploadService(store, storage);
  return { rows, storage, service };
}

describe('UploadService', () => {
  it('generates UUID objectKey, persists uploaded_assets row, and returns presign data', async () => {
    const h = createHarness();
    const res = await h.service.presignUpload(
      { folder: 'products', contentType: 'image/webp', sizeBytes: 120_000 },
      'admin-uuid-1'
    );

    expect(res.objectKey).toMatch(/^products\/[0-9a-f-]{36}\.webp$/);
    expect(res.fileUrl).toBe(`https://cdn.test/${res.objectKey}`);
    expect(res.expiresInSec).toBe(300);
    expect(res.headers).toEqual({ 'Content-Type': 'image/webp' });
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0].uploadedById).toBe('admin-uuid-1');
  });

  it('cleans up only unattached assets older than cutoff', async () => {
    const h = createHarness();
    const oldOrphan = await h.service.presignUpload(
      { folder: 'schools', contentType: 'image/png', sizeBytes: 50_000 },
      'admin-1'
    );
    const oldAttached = await h.service.presignUpload(
      { folder: 'products', contentType: 'image/jpeg', sizeBytes: 80_000 },
      'admin-1'
    );
    const freshOrphan = await h.service.presignUpload(
      { folder: 'banners', contentType: 'image/webp', sizeBytes: 90_000 },
      'admin-1'
    );

    const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
    h.rows[0].createdAt = twoDaysAgo;
    h.rows[1].createdAt = twoDaysAgo;
    await h.service.markAttached(oldAttached.fileUrl);

    const result = await h.service.cleanupOrphaned(24);
    expect(result.deletedCount).toBe(1);
    expect(h.storage.deleteObject).toHaveBeenCalledWith(oldOrphan.objectKey);
    expect(h.storage.deleteObject).not.toHaveBeenCalledWith(oldAttached.objectKey);
    expect(h.storage.deleteObject).not.toHaveBeenCalledWith(freshOrphan.objectKey);
  });
});
