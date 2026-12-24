import { z } from 'zod';
import { paginationQuerySchema } from './pagination.schema';

export const notificationIdParamSchema = z.object({
  id: z.string().uuid('Invalid notification ID'),
});

export const notificationListQuerySchema = paginationQuerySchema;

export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
