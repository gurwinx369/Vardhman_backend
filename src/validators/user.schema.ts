import { z } from 'zod';
import { normalizeIndianPhone } from './auth.schema';

const indianPhoneSchema = z
  .string()
  .trim()
  .transform(normalizeIndianPhone)
  .refine((v) => /^\+91[6-9]\d{9}$/.test(v), {
    message: 'Enter a valid 10-digit Indian mobile number',
  });

const pincodeSchema = z
  .string()
  .trim()
  .regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit Indian pincode');

export const addressIdParamSchema = z.object({
  id: z.string().uuid('Invalid address ID'),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email('Enter a valid email address'))
    .nullable()
    .optional(),
  schoolIds: z
    .array(z.string().uuid('Invalid school ID'))
    .max(20)
    .transform((arr) => [...new Set(arr)])
    .optional(),
});

export const addressBodySchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: indianPhoneSchema,
  line: z.string().trim().min(4).max(250),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: pincodeSchema,
  isDefault: z.boolean().optional(),
});

export const saveCartSchema = z.object({
  items: z
    .array(
      z.object({
        variantId: z.string().uuid('Invalid variant ID'),
        qty: z.coerce.number().int().min(1, 'qty must be at least 1').max(50, 'qty must not exceed 50'),
      })
    )
    .max(50),
  merge: z.boolean().default(false),
});

export const saveWishlistSchema = z.object({
  productIds: z
    .array(z.string().uuid('Invalid product ID'))
    .max(100)
    .transform((arr) => [...new Set(arr)]),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type AddressBodyInput = z.infer<typeof addressBodySchema>;
export type SaveCartInput = z.infer<typeof saveCartSchema>;
export type SaveWishlistInput = z.infer<typeof saveWishlistSchema>;
