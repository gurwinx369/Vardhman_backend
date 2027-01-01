import { createHash, randomUUID } from 'crypto';
import sharp from 'sharp';
import type { UploadStore } from '../repositories/UploadRepository';
import type { StorageProvider } from './storageProvider';
import { AppError } from '../utils/AppError';
import {
  EXTENSION_BY_MIME,
  type AllowedImageWidth,
  type PresignUploadInput,
} from '../validators/upload.schema';

export const PRESIGN_EXPIRES_IN_SEC = 300; // 5 minutes
const MAX_CACHE_BYTES = 64 * 1024 * 1024; // 64 MB bounded LRU cache
const MAX_CACHE_ENTRY_BYTES = 2 * 1024 * 1024; // skip caching single blobs > 2 MB

export interface PresignUploadResponse {
  uploadUrl: string;
  fileUrl: string;
  objectKey: string;
  expiresInSec: number;
  headers: {
    'Content-Type': string;
  };
}

export interface PublicImageResult {
  body: Buffer;
  contentType: string;
  etag: string;
}

interface CacheEntry {
  body: Buffer;
  contentType: string;
  etag: string;
  size: number;
}

class BoundedLruImageCache {
  private readonly map = new Map<string, CacheEntry>();
  private totalBytes = 0;

  get(key: string): CacheEntry | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, entry);
    return entry;
  }

  set(key: string, entry: CacheEntry): void {
    if (entry.size > MAX_CACHE_ENTRY_BYTES) return;
    const prev = this.map.get(key);
    if (prev) {
      this.totalBytes -= prev.size;
      this.map.delete(key);
    }
    while (this.totalBytes + entry.size > MAX_CACHE_BYTES && this.map.size > 0) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (oldest) this.totalBytes -= oldest.size;
    }
    this.map.set(key, entry);
    this.totalBytes += entry.size;
  }
}

function computeEtag(body: Buffer): string {
  return `"${createHash('sha256').update(body).digest('hex').slice(0, 24)}"`;
}

export interface GetPublicImageOptions {
  width?: AllowedImageWidth;
  accept?: string;
}

export class UploadService {
  private readonly cache = new BoundedLruImageCache();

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

  private resolveSafeMime(filename: string): 'image/jpeg' | 'image/png' | 'image/webp' | null {
    const ext = filename.split('.').pop()?.toLowerCase();
    if (ext === 'jpg') return 'image/jpeg';
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    return null;
  }

  private async getRawObject(objectKey: string, safeMime: string): Promise<CacheEntry> {
    const rawKey = `raw:${objectKey}`;
    const cachedRaw = this.cache.get(rawKey);
    if (cachedRaw) return cachedRaw;

    if (!this.storageProvider.getObject) {
      throw new AppError(404, 'NOT_FOUND', 'File proxy is not enabled for this storage provider');
    }
    const obj = await this.storageProvider.getObject(objectKey);
    if (!obj) {
      throw new AppError(404, 'NOT_FOUND', 'Image not found');
    }
    const entry: CacheEntry = {
      body: obj.body,
      contentType: safeMime,
      etag: computeEtag(obj.body),
      size: obj.body.length,
    };
    this.cache.set(rawKey, entry);
    return entry;
  }

  async getPublicImage(
    folder: string,
    filename: string,
    options: GetPublicImageOptions = {}
  ): Promise<PublicImageResult> {
    const safeMime = this.resolveSafeMime(filename);
    if (!safeMime) {
      throw new AppError(404, 'NOT_FOUND', 'Image not found');
    }

    const objectKey = `${folder}/${filename}`;
    const width = options.width;
    const acceptsWebp = typeof options.accept === 'string' && options.accept.includes('image/webp');
    const shouldEncodeWebp = Boolean(width) && acceptsWebp;
    const variantKey =
      width === undefined
        ? `raw:${objectKey}`
        : `tx:${objectKey}:w${width}:${shouldEncodeWebp ? 'webp' : safeMime}`;

    const cachedVariant = this.cache.get(variantKey);
    if (cachedVariant) {
      return {
        body: cachedVariant.body,
        contentType: cachedVariant.contentType,
        etag: cachedVariant.etag,
      };
    }

    const raw = await this.getRawObject(objectKey, safeMime);
    if (width === undefined) {
      return {
        body: raw.body,
        contentType: raw.contentType,
        etag: raw.etag,
      };
    }

    try {
      const pipeline = sharp(raw.body)
        .rotate()
        .resize({ width, withoutEnlargement: true });

      let outBuf: Buffer;
      let outMime: string;
      if (shouldEncodeWebp || safeMime === 'image/webp') {
        outBuf = await pipeline.webp({ quality: 80 }).toBuffer();
        outMime = 'image/webp';
      } else if (safeMime === 'image/png') {
        outBuf = await pipeline.png({ compressionLevel: 8 }).toBuffer();
        outMime = 'image/png';
      } else {
        outBuf = await pipeline.jpeg({ quality: 80, mozjpeg: true }).toBuffer();
        outMime = 'image/jpeg';
      }

      const txEntry: CacheEntry = {
        body: outBuf,
        contentType: outMime,
        etag: computeEtag(outBuf),
        size: outBuf.length,
      };
      this.cache.set(variantKey, txEntry);
      return {
        body: txEntry.body,
        contentType: txEntry.contentType,
        etag: txEntry.etag,
      };
    } catch {
      // Fallback safely to original bytes if an image cannot be decoded by sharp
      return {
        body: raw.body,
        contentType: raw.contentType,
        etag: raw.etag,
      };
    }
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
