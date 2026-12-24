import { z } from 'zod';
import { paginationQuerySchema } from './pagination.schema';

export const variantIdParamSchema = z.object({
  id: z.string().uuid('Invalid variant ID'),
});

export const adjustStockSchema = z.object({
  delta: z
    .number()
    .int('delta must be an integer')
    .min(-100_000)
    .max(100_000)
    .refine((v) => v !== 0, { message: 'delta must not be zero' }),
  reason: z.string().trim().min(2, 'Reason must be at least 2 characters').max(200),
});

export const lowStockQuerySchema = paginationQuerySchema;

export type AdjustStockInput = z.infer<typeof adjustStockSchema>;
export type LowStockQuery = z.infer<typeof lowStockQuerySchema>;
