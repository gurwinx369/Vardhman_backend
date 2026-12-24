import { z } from 'zod';
import { paginationQuerySchema } from './pagination.schema';
import { CANONICAL_CLASS_LEVELS } from './school.schema';

export const GENDERS = ['Boys', 'Girls', 'Unisex'] as const;

export const STAGE_CLASS_MAP: Record<string, string[]> = {
  'pre-primary': ['N', 'LKG', 'UKG'],
  primary: ['1', '2', '3', '4', '5'],
  middle: ['6', '7', '8'],
  secondary: ['9', '10'],
  senior: ['11', '12'],
};

const httpsUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (v) => {
      try {
        return new URL(v).protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Image URL must be a valid https:// URL' }
  );

const categorySlugSchema = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must contain lowercase letters, numbers, and hyphens only');

export const productIdParamSchema = z.object({
  id: z.string().uuid('Invalid product ID'),
});

export const categoryIdParamSchema = z.object({
  id: z.string().uuid('Invalid category ID'),
});

export const publicProductListQuerySchema = paginationQuerySchema.extend({
  category: categorySlugSchema.optional(),
  query: z.string().trim().max(100).optional(),
  school: z.string().trim().min(1).max(100).optional(),
  class: z.enum(CANONICAL_CLASS_LEVELS).optional(),
  stage: z.enum(['pre-primary', 'primary', 'middle', 'secondary', 'senior']).optional(),
});

export const recommendedQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(8),
});

export const adminProductListQuerySchema = paginationQuerySchema.extend({
  query: z.string().trim().max(100).optional(),
  schoolId: z.string().uuid().optional(),
  category: categorySlugSchema.optional(),
  draft: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

export const variantInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    size: z.string().trim().min(1, 'Size is required').max(20),
    sizeSortOrder: z.coerce.number().int().min(0).max(1000).default(0),
    color: z.string().trim().min(1).max(40).default('Default'),
    price: z.coerce.number().finite().positive('Selling price must be greater than 0').max(1_000_000),
    mrp: z.coerce.number().finite().positive('MRP must be greater than 0').max(1_000_000),
    stock: z.coerce.number().int().min(0).max(1_000_000).default(0),
    lowStockThreshold: z.coerce.number().int().min(0).max(10_000).default(5),
  })
  .refine((v) => v.price <= v.mrp, {
    message: 'Selling price must not exceed MRP',
    path: ['price'],
  });

function validateUniqueVariants(
  variants: Array<{ size: string; color: string }>,
  ctx: z.RefinementCtx
) {
  const seen = new Set<string>();
  variants.forEach((v, idx) => {
    const key = `${v.size.toLowerCase()}::${v.color.toLowerCase()}`;
    if (seen.has(key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['variants', idx],
        message: `Duplicate variant for size "${v.size}" and color "${v.color}"`,
      });
    }
    seen.add(key);
  });
}

export const createProductSchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    shortName: z.string().trim().min(2).max(60).optional(),
    schoolId: z.string().uuid().nullable().optional(),
    category: categorySlugSchema,
    description: z.string().trim().max(2000).nullable().optional(),
    fabric: z.string().trim().max(300).nullable().optional(),
    care: z.string().trim().max(500).nullable().optional(),
    specs: z.record(z.string(), z.string()).optional(),
    features: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    gender: z.enum(GENDERS).default('Unisex'),
    classLevels: z
      .array(z.enum(CANONICAL_CLASS_LEVELS))
      .max(15)
      .transform((arr) => [...new Set(arr)])
      .optional(),
    draft: z.boolean().default(false),
    inSet: z.boolean().default(false),
    photos: z.array(httpsUrlSchema).max(8).optional(),
    variants: z.array(variantInputSchema).min(1, 'At least one variant is required').max(50),
  })
  .superRefine((data, ctx) => validateUniqueVariants(data.variants, ctx));

export const updateProductSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    shortName: z.string().trim().min(2).max(60).optional(),
    schoolId: z.string().uuid().nullable().optional(),
    category: categorySlugSchema.optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    fabric: z.string().trim().max(300).nullable().optional(),
    care: z.string().trim().max(500).nullable().optional(),
    specs: z.record(z.string(), z.string()).optional(),
    features: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    gender: z.enum(GENDERS).optional(),
    classLevels: z
      .array(z.enum(CANONICAL_CLASS_LEVELS))
      .max(15)
      .transform((arr) => [...new Set(arr)])
      .optional(),
    draft: z.boolean().optional(),
    inSet: z.boolean().optional(),
    photos: z.array(httpsUrlSchema).max(8).optional(),
    variants: z.array(variantInputSchema).min(1).max(50).optional(),
  })
  .superRefine((data, ctx) => {
    if (Object.keys(data).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'At least one field must be provided to update',
      });
    }
    if (data.variants) validateUniqueVariants(data.variants, ctx);
  });

export const createCategorySchema = z.object({
  slug: categorySlugSchema,
  label: z.string().trim().min(2).max(60),
  sortOrder: z.coerce.number().int().min(0).max(1000).default(0),
});

export const updateCategorySchema = z
  .object({
    slug: categorySlugSchema.optional(),
    label: z.string().trim().min(2).max(60).optional(),
    sortOrder: z.coerce.number().int().min(0).max(1000).optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: 'At least one field must be provided to update',
  });

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type PublicProductListQuery = z.infer<typeof publicProductListQuerySchema>;
export type AdminProductListQuery = z.infer<typeof adminProductListQuerySchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
