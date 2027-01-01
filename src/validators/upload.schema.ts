import { z } from 'zod';

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];

export const UPLOAD_FOLDERS = ['products', 'schools', 'banners'] as const;
export type UploadFolder = (typeof UPLOAD_FOLDERS)[number];

export const MAX_UPLOAD_BYTES: Record<UploadFolder, number> = {
  schools: 2 * 1024 * 1024, // 2 MB logos
  products: 5 * 1024 * 1024, // 5 MB product photos
  banners: 5 * 1024 * 1024, // 5 MB homepage banners
};

export const EXTENSION_BY_MIME: Record<AllowedImageType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const presignUploadSchema = z
  .object({
    folder: z.enum(UPLOAD_FOLDERS),
    contentType: z.enum(ALLOWED_IMAGE_TYPES, {
      message: 'Only image/jpeg, image/png, and image/webp uploads are allowed',
    }),
    sizeBytes: z.coerce.number().int().positive('sizeBytes must be a positive integer'),
  })
  .superRefine((data, ctx) => {
    const max = MAX_UPLOAD_BYTES[data.folder];
    if (data.sizeBytes > max) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sizeBytes'],
        message: `File exceeds maximum size of ${Math.round(max / (1024 * 1024))} MB for ${data.folder}`,
      });
    }
  });

export type PresignUploadInput = z.infer<typeof presignUploadSchema>;

export const uploadFileParamsSchema = z.object({
  folder: z.enum(UPLOAD_FOLDERS),
  filename: z
    .string()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i, 'Invalid file name'),
});

export type UploadFileParams = z.infer<typeof uploadFileParamsSchema>;

export const ALLOWED_IMAGE_WIDTHS = [160, 320, 640, 1080] as const;
export type AllowedImageWidth = (typeof ALLOWED_IMAGE_WIDTHS)[number];

export const uploadFileQuerySchema = z.object({
  w: z
    .string()
    .trim()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val === '') return undefined;
      if (!/^\d+$/.test(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Width must be one of ${ALLOWED_IMAGE_WIDTHS.join(', ')}`,
        });
        return z.NEVER;
      }
      const num = Number(val);
      if (!(ALLOWED_IMAGE_WIDTHS as readonly number[]).includes(num)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Width must be one of ${ALLOWED_IMAGE_WIDTHS.join(', ')}`,
        });
        return z.NEVER;
      }
      return num as AllowedImageWidth;
    }),
});

export type UploadFileQuery = z.infer<typeof uploadFileQuerySchema>;
