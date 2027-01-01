import { z } from 'zod';
import { paginationQuerySchema } from './pagination.schema';

export const notificationIdParamSchema = z.object({
  id: z.string().uuid('Invalid notification ID'),
});

export const notificationListQuerySchema = paginationQuerySchema;

export const customerNotificationCategorySchema = z.enum(['all', 'orders', 'news']);

export const customerNotificationListQuerySchema = paginationQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  category: customerNotificationCategorySchema.default('all'),
});

export const customerNotificationDeleteQuerySchema = z.object({
  category: customerNotificationCategorySchema.default('all'),
});

export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
export type CustomerNotificationCategory = z.infer<typeof customerNotificationCategorySchema>;
export type CustomerNotificationListQuery = z.infer<typeof customerNotificationListQuerySchema>;
export type CustomerNotificationDeleteQuery = z.infer<typeof customerNotificationDeleteQuerySchema>;
