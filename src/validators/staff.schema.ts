import { z } from 'zod';
import { paginationQuerySchema } from './pagination.schema';
import { usernameSchema } from './auth.schema';

export const STAFF_ROLES = ['staff', 'admin'] as const;

export const staffIdParamSchema = z.object({
  id: z.string().uuid('Invalid staff ID'),
});

export const staffListQuerySchema = paginationQuerySchema;

export const createStaffSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
    username: usernameSchema,
    email: z.email('Valid email address is required').max(160).nullable().optional(),
    role: z.enum(STAFF_ROLES).default('staff'),
    password: z
      .string()
      .min(10, 'Password must be at least 10 characters')
      .max(128)
      .optional(),
  })
  .refine((d) => Boolean(d.password) || Boolean(d.email), {
    message: 'Password is required when creating a username-only staff account without email',
    path: ['password'],
  });

export const adminResetPasswordSchema = z.object({
  newPassword: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(128),
});

export const updateStaffSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    role: z.enum(STAFF_ROLES).optional(),
    active: z.boolean().optional(),
  })
  .refine(
    (d) => d.name !== undefined || d.role !== undefined || d.active !== undefined,
    { message: 'Provide at least one field to update' }
  );

export type StaffListQuery = z.infer<typeof staffListQuerySchema>;
export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;
export type AdminResetPasswordInput = z.infer<typeof adminResetPasswordSchema>;
