import { z } from 'zod';

/**
 * Normalizes Indian mobile numbers to E.164 (+91XXXXXXXXXX).
 */
export function normalizeIndianPhone(input: string): string {
  const cleaned = input.replace(/[\s()-]/g, '');
  if (/^\+91[6-9]\d{9}$/.test(cleaned)) return cleaned;
  if (/^91[6-9]\d{9}$/.test(cleaned)) return `+${cleaned}`;
  if (/^[6-9]\d{9}$/.test(cleaned)) return `+91${cleaned}`;
  return cleaned;
}

const indianPhoneSchema = z
  .string()
  .trim()
  .transform(normalizeIndianPhone)
  .refine((v) => /^\+91[6-9]\d{9}$/.test(v), {
    message: 'Enter a valid 10-digit Indian mobile number',
  });

export const otpRequestSchema = z.object({
  phone: indianPhoneSchema,
});

export const otpVerifySchema = z.object({
  phone: indianPhoneSchema,
  code: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
  name: z.string().trim().min(2).max(100).optional(),
});

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,32}$/, 'Username must be 3-32 characters (lowercase letters, numbers, ., _, -)');

export const loginSchema = z.object({
  username: usernameSchema,
  password: z.string().min(1, 'Password is required').max(200),
});

export const refreshSchema = z
  .object({
    refreshToken: z.string().trim().min(10).max(512).optional(),
  })
  .optional()
  .default({});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address')),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16).max(512),
  newPassword: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(200),
});

export const registerCustomerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address')),
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(200),
  phone: indianPhoneSchema.optional(),
});

export const customerLoginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address')),
  password: z.string().min(1, 'Password is required').max(200),
});

export const googleLoginSchema = z.object({
  idToken: z.string().trim().min(20, 'Valid Google ID token is required').max(4096),
});

export type RegisterCustomerInput = z.infer<typeof registerCustomerSchema>;
export type CustomerLoginInput = z.infer<typeof customerLoginSchema>;
export type GoogleLoginInput = z.infer<typeof googleLoginSchema>;
