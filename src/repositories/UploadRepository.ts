import type { PrismaClient, UploadedAsset } from '@prisma/client';
import type { UploadFolder } from '../validators/upload.schema';

export interface CreateUploadedAssetInput {
  objectKey: string;
  url: string;
  folder: UploadFolder;
  contentType: string;
  sizeBytes: number;
  uploadedById: string;
}

export interface UploadStore {
  create(input: CreateUploadedAssetInput): Promise<UploadedAsset>;
  markAttachedByUrl(url: string): Promise<void>;
  findOrphanedBefore(cutoff: Date): Promise<UploadedAsset[]>;
  markDeleted(id: string): Promise<void>;
}

export class UploadRepository implements UploadStore {
  constructor(private readonly prisma: PrismaClient) {}

  create(input: CreateUploadedAssetInput): Promise<UploadedAsset> {
    return this.prisma.uploadedAsset.create({
      data: input,
    });
  }

  async markAttachedByUrl(url: string): Promise<void> {
    await this.prisma.uploadedAsset.updateMany({
      where: { url, attachedAt: null, deletedAt: null },
      data: { attachedAt: new Date() },
    });
  }

  findOrphanedBefore(cutoff: Date): Promise<UploadedAsset[]> {
    return this.prisma.uploadedAsset.findMany({
      where: {
        attachedAt: null,
        deletedAt: null,
        createdAt: { lt: cutoff },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async markDeleted(id: string): Promise<void> {
    await this.prisma.uploadedAsset.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }
}
