import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Logger } from 'pino';
import type { UnifiedConfig } from '../config/unifiedConfig';

export interface PresignRequest {
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  expiresInSec: number;
}

export interface PresignResult {
  uploadUrl: string;
  fileUrl: string;
}

export interface StorageObjectResult {
  body: Buffer;
  contentType: string;
}

export interface StorageProvider {
  createPresignedUpload(req: PresignRequest): Promise<PresignResult>;
  deleteObject(objectKey: string): Promise<void>;
  getObject?(objectKey: string): Promise<StorageObjectResult | null>;
}

/**
 * S3-compatible provider (works with Cloudflare R2, AWS S3, Supabase Storage S3, MinIO).
 */
export class S3StorageProvider implements StorageProvider {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly publicBaseUrl: string;

  constructor(storage: UnifiedConfig['storage']) {
    this.bucket = storage.bucket;
    this.publicBaseUrl = storage.publicBaseUrl.replace(/\/+$/, '');
    this.client = new S3Client({
      region: storage.region || 'auto',
      ...(storage.endpoint ? { endpoint: storage.endpoint } : {}),
      credentials: {
        accessKeyId: storage.accessKey,
        secretAccessKey: storage.secretKey,
      },
    });
  }

  async createPresignedUpload(req: PresignRequest): Promise<PresignResult> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: req.objectKey,
      ContentType: req.contentType,
      ContentLength: req.sizeBytes,
    });
    const uploadUrl = await getSignedUrl(this.client, command, {
      expiresIn: req.expiresInSec,
    });
    return {
      uploadUrl,
      fileUrl: `${this.publicBaseUrl}/${req.objectKey}`,
    };
  }

  async deleteObject(objectKey: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      })
    );
  }

  async getObject(objectKey: string): Promise<StorageObjectResult | null> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        })
      );
      if (!res.Body) return null;
      const bytes = await res.Body.transformToByteArray();
      return {
        body: Buffer.from(bytes),
        contentType: res.ContentType || 'application/octet-stream',
      };
    } catch (err) {
      const s3Err = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (s3Err?.name === 'NoSuchKey' || s3Err?.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw err;
    }
  }
}

/**
 * Local dev placeholder until real S3/R2 credentials are configured in .env.
 * Throws in production so misconfigured deployments fail loudly.
 */
export class DevStorageProvider implements StorageProvider {
  constructor(
    private readonly logger: Logger,
    private readonly isProduction: boolean
  ) {}

  async createPresignedUpload(req: PresignRequest): Promise<PresignResult> {
    if (this.isProduction) {
      throw new Error('Object storage is not configured for production');
    }
    this.logger.info(
      { objectKey: req.objectKey, contentType: req.contentType, sizeBytes: req.sizeBytes },
      'DEV presigned upload generated (storage not configured)'
    );
    return {
      uploadUrl: `https://dev-storage.invalid/upload/${req.objectKey}?expiresIn=${req.expiresInSec}`,
      fileUrl: `https://dev-cdn.invalid/${req.objectKey}`,
    };
  }

  async deleteObject(objectKey: string): Promise<void> {
    if (this.isProduction) {
      throw new Error('Object storage is not configured for production');
    }
    this.logger.info({ objectKey }, 'DEV storage delete skipped');
  }
}
