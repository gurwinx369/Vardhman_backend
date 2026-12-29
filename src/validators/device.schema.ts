import { z } from 'zod';

export const PUSH_PLATFORMS = ['android', 'ios', 'web'] as const;

const tokenSchema = z
  .string()
  .trim()
  .min(16, 'Push token must be at least 16 characters')
  .max(4096, 'Push token is too long')
  .refine((v) => !/\s/.test(v), 'Push token must not contain whitespace');

export const registerPushTokenSchema = z.object({
  token: tokenSchema,
  platform: z.enum(PUSH_PLATFORMS),
  deviceLabel: z.string().trim().max(80).optional(),
});

export const unregisterPushTokenSchema = z.object({
  token: tokenSchema,
});

export type RegisterPushTokenInput = z.infer<typeof registerPushTokenSchema>;
export type UnregisterPushTokenInput = z.infer<typeof unregisterPushTokenSchema>;
