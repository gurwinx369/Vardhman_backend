import { z } from 'zod';

export const verifyPaymentSchema = z.object({
  orderId: z.string().uuid('Invalid order ID'),
  razorpayOrderId: z.string().trim().min(4).max(120),
  razorpayPaymentId: z.string().trim().min(4).max(120),
  razorpaySignature: z.string().trim().min(16).max(256),
});

const razorpayPaymentEntitySchema = z.object({
  id: z.string().min(1),
  order_id: z.string().min(1).optional(),
  amount: z.number().int().nonnegative(),
  currency: z.string().min(1).default('INR'),
  status: z.string().optional(),
  error_code: z.string().nullable().optional(),
  error_description: z.string().nullable().optional(),
});

const razorpayOrderEntitySchema = z.object({
  id: z.string().min(1),
  amount: z.number().int().nonnegative(),
  amount_paid: z.number().int().nonnegative().optional(),
  currency: z.string().min(1).default('INR'),
  status: z.string().optional(),
});

const razorpayRefundEntitySchema = z.object({
  id: z.string().min(1),
  payment_id: z.string().min(1),
  amount: z.number().int().positive(),
  status: z.string().optional(),
});

export const razorpayWebhookSchema = z.object({
  event: z.string().trim().min(1).max(100),
  payload: z.object({
    payment: z.object({ entity: razorpayPaymentEntitySchema }).optional(),
    order: z.object({ entity: razorpayOrderEntitySchema }).optional(),
    refund: z.object({ entity: razorpayRefundEntitySchema }).optional(),
  }),
});

export type VerifyPaymentInput = z.infer<typeof verifyPaymentSchema>;
export type RazorpayWebhookPayload = z.infer<typeof razorpayWebhookSchema>;
