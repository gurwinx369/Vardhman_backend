import { z } from 'zod';
import { paginationQuerySchema } from './pagination.schema';

export const API_ORDER_STATUSES = [
  'placed',
  'accepted',
  'packed',
  'shipped',
  'out-for-delivery',
  'delivered',
  'cancelled',
  'rejected',
] as const;

export const PATCHABLE_ORDER_STATUSES = [
  'placed',
  'packed',
  'shipped',
  'out-for-delivery',
  'delivered',
  'cancelled',
] as const;

export const ADMIN_ORDER_STATUS_FILTERS = ['new', ...API_ORDER_STATUSES] as const;
export const PAYMENT_METHODS = ['upi', 'card', 'cod'] as const;

export const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{8,128}$/;

export const orderIdParamSchema = z.object({
  id: z.string().uuid('Invalid order ID'),
});

const orderItemInputSchema = z.object({
  variantId: z.string().uuid('Invalid variant ID'),
  qty: z.coerce.number().int().min(1, 'qty must be at least 1').max(50, 'qty must not exceed 50'),
});

/**
 * Note: Zod default strip mode intentionally ignores any extra client-sent
 * price, subtotal, discount, total, status, or paymentStatus fields.
 */
export const checkoutQuoteSchema = z.object({
  items: z.array(orderItemInputSchema).min(1, 'At least one item is required').max(50),
  couponCode: z.string().trim().min(1).max(32).optional(),
  pincode: z.string().trim().regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit Indian pincode').optional(),
});

export const createOrderSchema = z.object({
  items: z.array(orderItemInputSchema).min(1, 'At least one item is required').max(50),
  addressId: z.string().uuid('Invalid address ID'),
  couponCode: z.string().trim().min(1).max(32).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS),
});

export const customerOrderListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(API_ORDER_STATUSES).optional(),
});

export const adminOrderListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(ADMIN_ORDER_STATUS_FILTERS).optional(),
  query: z.string().trim().max(100).optional(),
});

export const recentOrdersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum(PATCHABLE_ORDER_STATUSES),
  courier: z.string().trim().max(100).optional(),
  trackingNumber: z.string().trim().max(120).optional(),
  eta: z.string().trim().max(80).optional(),
  note: z.string().trim().max(300).optional(),
  cancelReason: z.string().trim().max(300).optional(),
});

const MAX_DELIVERY_LEAD_MS = 60 * 24 * 60 * 60 * 1000;

export const acceptOrderSchema = z.object({
  deliveryDateTime: z.coerce
    .date({ message: 'Provide a valid ISO-8601 deliveryDateTime' })
    .refine((d) => d.getTime() > Date.now(), {
      message: 'deliveryDateTime must be in the future',
    })
    .refine((d) => d.getTime() <= Date.now() + MAX_DELIVERY_LEAD_MS, {
      message: 'deliveryDateTime must be within 60 days',
    }),
  note: z.string().trim().max(300).optional(),
});

export const rejectOrderSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Rejection reason must be at least 3 characters')
    .max(300, 'Rejection reason must not exceed 300 characters'),
});

export type CheckoutQuoteInput = z.infer<typeof checkoutQuoteSchema>;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type CustomerOrderListQuery = z.infer<typeof customerOrderListQuerySchema>;
export type AdminOrderListQuery = z.infer<typeof adminOrderListQuerySchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
export type AcceptOrderInput = z.infer<typeof acceptOrderSchema>;
export type RejectOrderInput = z.infer<typeof rejectOrderSchema>;
