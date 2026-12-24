import { z } from 'zod';
import { paginationQuerySchema } from './pagination.schema';

export const SCHOOL_BOARDS = ['CBSE', 'ICSE', 'STATE', 'CAMBRIDGE', 'IB'] as const;

export const CANONICAL_CLASS_LEVELS = [
  'N',
  'LKG',
  'UKG',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  '11',
  '12',
] as const;

const httpsUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (v) => {
      try {
        const u = new URL(v);
        return u.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'logoUrl must be a valid https:// URL' }
  );

const slugSchema = z
  .string()
  .trim()
  .min(2)
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must contain lowercase letters, numbers, and hyphens only');

const classLevelsSchema = z
  .array(z.enum(CANONICAL_CLASS_LEVELS))
  .max(15)
  .transform((arr) => [...new Set(arr)]);

const uniformColorsSchema = z
  .array(z.string().trim().min(1).max(40))
  .max(12)
  .transform((arr) => [...new Set(arr)]);

export const schoolIdParamSchema = z.object({
  id: z.string().uuid('Invalid school ID'),
});

export const schoolSlugParamSchema = z.object({
  slug: slugSchema,
});

export const publicSchoolListQuerySchema = paginationQuerySchema.extend({
  type: z.string().trim().min(1).max(50).optional(),
  query: z.string().trim().max(100).optional(),
  board: z.enum(SCHOOL_BOARDS).optional(),
});

export const adminSchoolListQuerySchema = paginationQuerySchema.extend({
  query: z.string().trim().max(100).optional(),
  board: z.enum(SCHOOL_BOARDS).optional(),
  visible: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

export const createSchoolSchema = z.object({
  name: z.string().trim().min(2, 'School name must be at least 2 characters').max(150),
  slug: slugSchema.optional(),
  shortName: z.string().trim().min(2).max(50).optional(),
  board: z.enum(SCHOOL_BOARDS),
  affiliationCode: z.string().trim().max(80).nullable().optional(),
  type: z.string().trim().max(50).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  logoUrl: httpsUrlSchema.nullable().optional(),
  uniformColors: uniformColorsSchema.optional(),
  classLevels: classLevelsSchema.optional(),
  showInCustomerApp: z.boolean().optional(),
  deliveryDays: z.coerce.number().int().min(0).max(90).nullable().optional(),
});

export const updateSchoolSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    slug: slugSchema.optional(),
    shortName: z.string().trim().min(2).max(50).optional(),
    board: z.enum(SCHOOL_BOARDS).optional(),
    affiliationCode: z.string().trim().max(80).nullable().optional(),
    type: z.string().trim().max(50).nullable().optional(),
    address: z.string().trim().max(300).nullable().optional(),
    location: z.string().trim().max(120).nullable().optional(),
    logoUrl: httpsUrlSchema.nullable().optional(),
    uniformColors: uniformColorsSchema.optional(),
    classLevels: classLevelsSchema.optional(),
    showInCustomerApp: z.boolean().optional(),
    deliveryDays: z.coerce.number().int().min(0).max(90).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update',
  });

export type CreateSchoolInput = z.infer<typeof createSchoolSchema>;
export type UpdateSchoolInput = z.infer<typeof updateSchoolSchema>;
export type PublicSchoolListQuery = z.infer<typeof publicSchoolListQuerySchema>;
export type AdminSchoolListQuery = z.infer<typeof adminSchoolListQuerySchema>;
