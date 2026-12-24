import pino from 'pino';

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-razorpay-signature"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.code',
  '*.otp',
  '*.secret',
  '*.webhookSecret',
  '*.apiKey',
  '*.signature',
  '*.razorpaySignature',
  '*.razorpay_signature',
];

export function createLogger(level: string = 'info') {
  return pino({
    level,
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
    base: { service: 'vardhman-backend' },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
