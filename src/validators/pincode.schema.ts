import { z } from 'zod';
import { paginationQuerySchema } from './pagination.schema';

export const pincodeValueSchema = z
  .string()
  .trim()
  .regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit Indian pincode');

export const pincodeParamSchema = z.object({
  pincode: pincodeValueSchema,
});

export const adminPincodeListQuerySchema = paginationQuerySchema.extend({
  active: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  query: z.string().trim().max(100).optional(),
});

export const createPincodeSchema = z.object({
  pincode: pincodeValueSchema,
  area: z.string().trim().min(2, 'Area name must be at least 2 characters').max(120),
  city: z.string().trim().min(2).max(80).default('Bathinda'),
  active: z.boolean().default(true),
});

export const updatePincodeSchema = z
  .object({
    area: z.string().trim().min(2).max(120).optional(),
    city: z.string().trim().min(2).max(80).optional(),
    active: z.boolean().optional(),
  })
  .refine(
    (d) => d.area !== undefined || d.city !== undefined || d.active !== undefined,
    { message: 'Provide at least one field to update' }
  );

export type AdminPincodeListQuery = z.infer<typeof adminPincodeListQuerySchema>;
export type CreatePincodeInput = z.infer<typeof createPincodeSchema>;
export type UpdatePincodeInput = z.infer<typeof updatePincodeSchema>;
