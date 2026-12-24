import { randomUUID } from 'crypto';
import type { UploadStore } from '../repositories/UploadRepository';
import type { StorageObjectResult, StorageProvider } from './storageProvider';
import { AppError } from '../utils/AppError';
import { EXTENSION_BY_MIME, type PresignUploadInput } from '../validators/upload.schema';

export const PRESIGN_EXPIRES_IN_SEC = 300; // 5 minutes

export interface PresignUploadResponse {
  uploadUrl: string;
  fileUrl: string;
  objectKey: string;
  expiresInSec: number;
  headers: {
    'Content-Type': string;
  };
}

export class UploadService {
  constructor(
    private readonly uploadStore: UploadStore,
    private readonly storageProvider: StorageProvider
  ) {}

  async presignUpload(
    input: PresignUploadInput,
    uploadedById: string
  ): Promise<PresignUploadResponse> {
    const ext = EXTENSION_BY_MIME[input.contentType];
    // Server-generated UUID object key — never trust client filenames
    const objectKey = `${input.folder}/${randomUUID()}.${ext}`;

    const presigned = await this.storageProvider.createPresignedUpload({
      objectKey,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      expiresInSec: PRESIGN_EXPIRES_IN_SEC,
    });

    await this.uploadStore.create({
      objectKey,
      url: presigned.fileUrl,
      folder: input.folder,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      uploadedById,
    });

    return {
      uploadUrl: presigned.uploadUrl,
      fileUrl: presigned.fileUrl,
      objectKey,
      expiresInSec: PRESIGN_EXPIRES_IN_SEC,
      headers: {
        'Content-Type': input.contentType,
      },
    };
  }

  async markAttached(url: string): Promise<void> {
    await this.uploadStore.markAttachedByUrl(url);
  }

  async getPublicImage(folder: string, filename: string): Promise<StorageObjectResult> {
    if (!this.storageProvider.getObject) {
      throw new AppError(404, 'NOT_FOUND', 'File proxy is not enabled for this storage provider');
    }
    const objectKey = `${folder}/${filename}`;
    const obj = await this.storageProvider.getObject(objectKey);
    if (!obj) {
      throw new AppError(404, 'NOT_FOUND', 'Image not found');
    }
    const ext = filename.split('.').pop()?.toLowerCase();
    const safeMime =
      ext === 'jpg'
        ? 'image/jpeg'
        : ext === 'png'
          ? 'image/png'
          : ext === 'webp'
            ? 'image/webp'
            : null;
    if (!safeMime) {
      throw new AppError(404, 'NOT_FOUND', 'Image not found');
    }
    return {
      body: obj.body,
      contentType: safeMime,
    };
  }

  /**
   * Removes unattached uploaded assets older than olderThanHours.
   * Safe to invoke from a scheduled worker/cron.
   */
  async cleanupOrphaned(olderThanHours = 24): Promise<{ deletedCount: number }> {
    const cutoff = new Date(Date.now() - olderThanHours * 60 * 60 * 1000);
    const orphans = await this.uploadStore.findOrphanedBefore(cutoff);
    let deletedCount = 0;

    for (const asset of orphans) {
      await this.storageProvider.deleteObject(asset.objectKey);
      await this.uploadStore.markDeleted(asset.id);
      deletedCount += 1;
    }

    return { deletedCount };
  }
}
