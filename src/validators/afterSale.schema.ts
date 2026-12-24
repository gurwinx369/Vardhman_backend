import { z } from 'zod';
import { paginationQuerySchema } from './pagination.schema';

export const EXCHANGE_STATUSES = ['requested', 'approved', 'rejected', 'completed'] as const;
export const ADMIN_EXCHANGE_UPDATE_STATUSES = ['approved', 'rejected', 'completed'] as const;

export const entityIdParamSchema = z.object({
  id: z.string().uuid('Invalid ID'),
});

export const cancelOrderSchema = z.object({
  reason: z.string().trim().min(3, 'Please provide a cancellation reason').max(300),
});

export const createExchangeSchema = z.object({
  orderItemId: z.string().uuid('Invalid orderItemId'),
  requestedVariantId: z.string().uuid('Invalid requestedVariantId'),
  qty: z.coerce.number().int().min(1, 'qty must be at least 1').max(50, 'qty must not exceed 50'),
  reason: z.string().trim().min(3, 'Please provide an exchange reason').max(300),
});

export const adminExchangeListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(EXCHANGE_STATUSES).optional(),
});

export const updateExchangeStatusSchema = z.object({
  status: z.enum(ADMIN_EXCHANGE_UPDATE_STATUSES),
  adminNote: z.string().trim().max(300).optional(),
  restockReturned: z.boolean().optional(),
});

export const issueRefundSchema = z.object({
  amount: z.coerce.number().positive('Refund amount must be positive').max(1_000_000).optional(),
  reason: z.string().trim().min(3, 'Please provide a refund reason').max(300),
});

export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;
export type CreateExchangeInput = z.infer<typeof createExchangeSchema>;
export type AdminExchangeListQuery = z.infer<typeof adminExchangeListQuerySchema>;
export type UpdateExchangeStatusInput = z.infer<typeof updateExchangeStatusSchema>;
export type IssueRefundInput = z.infer<typeof issueRefundSchema>;
