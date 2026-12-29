import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
  CORS_ORIGINS: z.string().default(''),
  SENTRY_DSN: z.string().trim().optional().default(''),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),

  // Module 2: Auth
  JWT_ACCESS_SECRET: z
    .string()
    .trim()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z
    .string()
    .trim()
    .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  OTP_HASH_SECRET: z
    .string()
    .trim()
    .min(32, 'OTP_HASH_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).max(1440).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  OTP_TTL_MIN: z.coerce.number().int().min(1).max(15).default(5),
  PASSWORD_RESET_TTL_MIN: z.coerce.number().int().min(5).max(120).default(30),
  WEB_APP_URL: z.string().trim().optional().default(''),
  ENABLE_PHONE_OTP: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  GOOGLE_CLIENT_ID: z.string().trim().optional().default(''),

  // Module 3: S3-compatible object storage (optional in dev; required in prod when enabled)
  STORAGE_BUCKET: z.string().trim().optional().default(''),
  STORAGE_ACCESS_KEY: z.string().trim().optional().default(''),
  STORAGE_SECRET_KEY: z.string().trim().optional().default(''),
  STORAGE_REGION: z.string().trim().optional().default('auto'),
  STORAGE_ENDPOINT: z.string().trim().optional().default(''),
  STORAGE_PUBLIC_BASE_URL: z.string().trim().optional().default(''),

  // Module 5: Optional storefront cache revalidation webhook
  STOREFRONT_REVALIDATE_URL: z.string().trim().optional().default(''),
  STOREFRONT_REVALIDATE_SECRET: z.string().trim().optional().default(''),

  // Module 10: Payments (Razorpay — optional in dev/test; required in prod)
  RAZORPAY_KEY_ID: z.string().trim().optional().default(''),
  RAZORPAY_KEY_SECRET: z.string().trim().optional().default(''),
  RAZORPAY_WEBHOOK_SECRET: z.string().trim().optional().default(''),
  PAYMENT_TIMEOUT_MIN: z.coerce.number().int().min(1).max(1440).default(15),
  PAYMENT_TIMEOUT_INTERVAL_MS: z.coerce.number().int().min(10_000).max(600_000).default(60_000),
  AUTO_REFUND_ON_REJECT: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),

  // Module 11: Optional seller invoice metadata (leave GSTIN blank until client confirms)
  SELLER_NAME: z.string().trim().optional().default('Vardhman School Uniforms'),
  SELLER_ADDRESS: z.string().trim().optional().default(''),
  SELLER_GSTIN: z.string().trim().optional().default(''),

  // Module 12: Notifications & outbox worker
  SMS_API_KEY: z.string().trim().optional().default(''),
  SMS_DEVICE_ID: z.string().trim().optional().default(''),
  EMAIL_API_KEY: z.string().trim().optional().default(''),
  EMAIL_FROM: z.string().trim().optional().default('Vardhman School Uniforms <onboarding@resend.dev>'),
  NOTIFICATION_WORKER_INTERVAL_MS: z.coerce.number().int().min(5_000).max(300_000).default(15_000),

  // Phase 4: Firebase Cloud Messaging (optional; DevPushSender used when blank) & SSE heartbeat
  FIREBASE_PROJECT_ID: z.string().trim().optional().default(''),
  FIREBASE_CLIENT_EMAIL: z.string().trim().optional().default(''),
  FIREBASE_PRIVATE_KEY: z.string().trim().optional().default(''),
  ORDER_SSE_HEARTBEAT_MS: z.coerce.number().int().min(5_000).max(120_000).default(25_000),
});

export interface UnifiedConfig {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  isTest: boolean;
  port: number;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  trustProxy: number;
  database: {
    url: string;
  };
  cors: {
    origins: string[];
  };
  sentry: {
    dsn: string;
  };
  rateLimit: {
    windowMs: number;
    max: number;
  };
  auth: {
    jwtAccessSecret: string;
    jwtRefreshSecret: string;
    otpHashSecret: string;
    accessTokenTtlSec: number;
    refreshTokenTtlMs: number;
    otpTtlSec: number;
    passwordResetTtlMs: number;
    webAppUrl: string;
    enablePhoneOtp: boolean;
    googleClientIds: string[];
  };
  storage: {
    bucket: string;
    accessKey: string;
    secretKey: string;
    region: string;
    endpoint: string;
    publicBaseUrl: string;
    isConfigured: boolean;
  };
  storefront: {
    revalidateUrl: string;
    revalidateSecret: string;
  };
  payments: {
    razorpayKeyId: string;
    razorpayKeySecret: string;
    razorpayWebhookSecret: string;
    timeoutMs: number;
    timeoutIntervalMs: number;
    autoRefundOnReject: boolean;
    isConfigured: boolean;
  };
  seller: {
    name: string;
    address: string;
    gstin: string;
  };
  notifications: {
    smsApiKey: string;
    smsDeviceId: string;
    emailApiKey: string;
    emailFrom: string;
    workerIntervalMs: number;
    isConfigured: boolean;
    firebaseProjectId: string;
    firebaseClientEmail: string;
    firebasePrivateKey: string;
    pushConfigured: boolean;
  };
  sse: {
    heartbeatMs: number;
  };
}

export function parseCorsOrigins(raw: string, nodeEnv: string): string[] {
  const origins = raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (nodeEnv === 'production' && origins.includes('*')) {
    throw new Error('CORS_ORIGINS must not contain wildcard "*" in production');
  }
  return origins;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): UnifiedConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const data = parsed.data;
  const origins = parseCorsOrigins(data.CORS_ORIGINS, data.NODE_ENV);

  if (data.NODE_ENV === 'production' && origins.length === 0) {
    throw new Error('CORS_ORIGINS must list at least one origin in production');
  }

  if (
    data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET ||
    data.JWT_ACCESS_SECRET === data.OTP_HASH_SECRET ||
    data.JWT_REFRESH_SECRET === data.OTP_HASH_SECRET
  ) {
    throw new Error('JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, and OTP_HASH_SECRET must be distinct');
  }

  return Object.freeze({
    nodeEnv: data.NODE_ENV,
    isProduction: data.NODE_ENV === 'production',
    isTest: data.NODE_ENV === 'test',
    port: data.PORT,
    logLevel: data.LOG_LEVEL,
    trustProxy: data.TRUST_PROXY,
    database: Object.freeze({ url: data.DATABASE_URL }),
    cors: Object.freeze({ origins }),
    sentry: Object.freeze({ dsn: data.SENTRY_DSN }),
    rateLimit: Object.freeze({
      windowMs: data.RATE_LIMIT_WINDOW_MS,
      max: data.RATE_LIMIT_MAX,
    }),
    auth: Object.freeze({
      jwtAccessSecret: data.JWT_ACCESS_SECRET,
      jwtRefreshSecret: data.JWT_REFRESH_SECRET,
      otpHashSecret: data.OTP_HASH_SECRET,
      accessTokenTtlSec: data.ACCESS_TOKEN_TTL_MIN * 60,
      refreshTokenTtlMs: data.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
      otpTtlSec: data.OTP_TTL_MIN * 60,
      passwordResetTtlMs: data.PASSWORD_RESET_TTL_MIN * 60 * 1000,
      webAppUrl: (data.WEB_APP_URL || origins[0] || '').replace(/\/+$/, ''),
      enablePhoneOtp: data.ENABLE_PHONE_OTP,
      googleClientIds: data.GOOGLE_CLIENT_ID
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    }),
    storage: Object.freeze({
      bucket: data.STORAGE_BUCKET,
      accessKey: data.STORAGE_ACCESS_KEY,
      secretKey: data.STORAGE_SECRET_KEY,
      region: data.STORAGE_REGION || 'auto',
      endpoint: data.STORAGE_ENDPOINT.replace(/\/+$/, ''),
      publicBaseUrl: data.STORAGE_PUBLIC_BASE_URL.replace(/\/+$/, ''),
      isConfigured: Boolean(
        data.STORAGE_BUCKET &&
          data.STORAGE_ACCESS_KEY &&
          data.STORAGE_SECRET_KEY &&
          data.STORAGE_PUBLIC_BASE_URL
      ),
    }),
    storefront: Object.freeze({
      revalidateUrl: data.STOREFRONT_REVALIDATE_URL,
      revalidateSecret: data.STOREFRONT_REVALIDATE_SECRET,
    }),
    payments: Object.freeze({
      razorpayKeyId: data.RAZORPAY_KEY_ID,
      razorpayKeySecret: data.RAZORPAY_KEY_SECRET,
      razorpayWebhookSecret: data.RAZORPAY_WEBHOOK_SECRET,
      timeoutMs: data.PAYMENT_TIMEOUT_MIN * 60 * 1000,
      timeoutIntervalMs: data.PAYMENT_TIMEOUT_INTERVAL_MS,
      autoRefundOnReject: data.AUTO_REFUND_ON_REJECT,
      isConfigured: Boolean(
        data.RAZORPAY_KEY_ID && data.RAZORPAY_KEY_SECRET && data.RAZORPAY_WEBHOOK_SECRET
      ),
    }),
    seller: Object.freeze({
      name: data.SELLER_NAME || 'Vardhman School Uniforms',
      address: data.SELLER_ADDRESS,
      gstin: data.SELLER_GSTIN,
    }),
    notifications: Object.freeze({
      smsApiKey: data.SMS_API_KEY,
      smsDeviceId: data.SMS_DEVICE_ID,
      emailApiKey: data.EMAIL_API_KEY,
      emailFrom: data.EMAIL_FROM || 'Vardhman School Uniforms <onboarding@resend.dev>',
      workerIntervalMs: data.NOTIFICATION_WORKER_INTERVAL_MS,
      isConfigured: Boolean(data.SMS_API_KEY || data.EMAIL_API_KEY),
      firebaseProjectId: data.FIREBASE_PROJECT_ID,
      firebaseClientEmail: data.FIREBASE_CLIENT_EMAIL,
      firebasePrivateKey: data.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
      pushConfigured: Boolean(
        data.FIREBASE_PROJECT_ID && data.FIREBASE_CLIENT_EMAIL && data.FIREBASE_PRIVATE_KEY
      ),
    }),
    sse: Object.freeze({
      heartbeatMs: data.ORDER_SSE_HEARTBEAT_MS,
    }),
  });
}

let cachedConfig: UnifiedConfig | null = null;

/**
 * Single configuration source across the backend.
 * Lazily parsed on first access so tests can override env before loading.
 */
export function getConfig(): UnifiedConfig {
  if (!cachedConfig) {
    cachedConfig = loadConfig(process.env);
  }
  return cachedConfig;
}
