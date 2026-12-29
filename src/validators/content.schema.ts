import { z } from 'zod';
import { paginationQuerySchema } from './pagination.schema';
import { createImageUrlSchema } from './imageUrl';
import { normalizeIndianPhone } from './auth.schema';

export const COUPON_TYPES = ['percent', 'fixed'] as const;

const imageUrlSchema = createImageUrlSchema('imageUrl');

const couponCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => /^[A-Z0-9_-]{3,32}$/.test(v), {
    message: 'Coupon code must be 3-32 uppercase letters, digits, _ or -',
  });

export const contentIdParamSchema = z.object({
  id: z.string().uuid('Invalid ID'),
});

export const adminListQuerySchema = paginationQuerySchema;

export const createCouponSchema = z
  .object({
    code: couponCodeSchema,
    type: z.enum(COUPON_TYPES),
    value: z.coerce.number().finite().positive('value must be greater than 0'),
    minOrder: z.coerce.number().finite().min(0).default(0),
    maxDiscount: z.coerce.number().finite().positive().nullable().optional(),
    usageLimit: z.coerce.number().int().min(1).nullable().optional(),
    perUserLimit: z.coerce.number().int().min(1).nullable().optional(),
    validFrom: z.coerce.date(),
    validUntil: z.coerce.date(),
    active: z.boolean().default(true),
  })
  .superRefine((d, ctx) => {
    if (d.type === 'percent' && d.value > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'Percentage coupon value cannot exceed 100',
      });
    }
    if (d.validUntil <= d.validFrom) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['validUntil'],
        message: 'validUntil must be after validFrom',
      });
    }
  });

export const updateCouponSchema = z
  .object({
    code: couponCodeSchema.optional(),
    type: z.enum(COUPON_TYPES).optional(),
    value: z.coerce.number().finite().positive().optional(),
    minOrder: z.coerce.number().finite().min(0).optional(),
    maxDiscount: z.coerce.number().finite().positive().nullable().optional(),
    usageLimit: z.coerce.number().int().min(1).nullable().optional(),
    perUserLimit: z.coerce.number().int().min(1).nullable().optional(),
    validFrom: z.coerce.date().optional(),
    validUntil: z.coerce.date().optional(),
    active: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'At least one field must be provided' });

const bundleItemInputSchema = z.object({
  productId: z.string().uuid('Invalid product ID'),
  qty: z.coerce.number().int().min(1).max(20),
});

function checkUniqueBundleProducts(items: Array<{ productId: string }>, ctx: z.RefinementCtx) {
  const seen = new Set<string>();
  items.forEach((it, idx) => {
    if (seen.has(it.productId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['items', idx, 'productId'],
        message: 'Duplicate product in bundle',
      });
    }
    seen.add(it.productId);
  });
}

export const createBundleSchema = z
  .object({
    schoolId: z.string().uuid().nullable().optional(),
    name: z.string().trim().min(2).max(150),
    price: z.coerce.number().finite().positive().max(1_000_000),
    mrp: z.coerce.number().finite().positive().max(1_000_000),
    active: z.boolean().default(true),
    items: z.array(bundleItemInputSchema).min(1).max(30),
  })
  .superRefine((d, ctx) => {
    if (d.price > d.mrp) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['price'],
        message: 'Bundle price must not exceed MRP',
      });
    }
    checkUniqueBundleProducts(d.items, ctx);
  });

export const updateBundleSchema = z
  .object({
    schoolId: z.string().uuid().nullable().optional(),
    name: z.string().trim().min(2).max(150).optional(),
    price: z.coerce.number().finite().positive().max(1_000_000).optional(),
    mrp: z.coerce.number().finite().positive().max(1_000_000).optional(),
    active: z.boolean().optional(),
    items: z.array(bundleItemInputSchema).min(1).max(30).optional(),
  })
  .superRefine((d, ctx) => {
    if (Object.keys(d).length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'At least one field must be provided' });
    }
    if (d.items) checkUniqueBundleProducts(d.items, ctx);
  });

export const createBannerSchema = z.object({
  imageUrl: imageUrlSchema,
  title: z.string().trim().min(1).max(150),
  alt: z.string().trim().min(1).max(200),
  sortOrder: z.coerce.number().int().min(0).max(1000).default(0),
  active: z.boolean().default(true),
});

export const updateBannerSchema = z
  .object({
    imageUrl: imageUrlSchema.optional(),
    title: z.string().trim().min(1).max(150).optional(),
    alt: z.string().trim().min(1).max(200).optional(),
    sortOrder: z.coerce.number().int().min(0).max(1000).optional(),
    active: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'At least one field must be provided' });

export const updateSettingsSchema = z
  .object({
    deliveryFee: z.coerce.number().finite().min(0).max(100_000).optional(),
    freeDeliveryAbove: z.coerce.number().finite().min(0).max(1_000_000).nullable().optional(),
    exchangeDays: z.coerce.number().int().min(0).max(90).optional(),
    dailyRevenueTarget: z.coerce.number().finite().min(0).max(100_000_000).optional(),
    shopContactPhone: z
      .string()
      .trim()
      .transform(normalizeIndianPhone)
      .refine((v) => /^\+91[6-9]\d{9}$/.test(v), {
        message: 'Enter a valid 10-digit Indian mobile number',
      })
      .nullable()
      .optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'At least one field must be provided' });

export type CreateCouponInput = z.infer<typeof createCouponSchema>;
export type UpdateCouponInput = z.infer<typeof updateCouponSchema>;
export type CreateBundleInput = z.infer<typeof createBundleSchema>;
export type UpdateBundleInput = z.infer<typeof updateBundleSchema>;
export type CreateBannerInput = z.infer<typeof createBannerSchema>;
export type UpdateBannerInput = z.infer<typeof updateBannerSchema>;
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
