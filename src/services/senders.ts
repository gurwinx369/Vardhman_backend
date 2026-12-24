import type { Logger } from 'pino';

export interface OtpSender {
  sendOtp(phone: string, code: string): Promise<void>;
}

export interface EmailSender {
  sendPasswordReset(email: string, resetUrl: string): Promise<void>;
}

/**
 * Placeholder sender for local development until a DLT-registered Indian SMS provider
 * (Module 12 / SMS_API_KEY) is wired. Never logs OTP codes in production.
 */
export class DevOtpSender implements OtpSender {
  constructor(
    private readonly logger: Logger,
    private readonly isProduction: boolean
  ) {}

  async sendOtp(phone: string, code: string): Promise<void> {
    if (this.isProduction) {
      throw new Error('SMS OTP provider is not configured for production');
    }
    this.logger.info({ phone: maskPhone(phone), devOtpPreview: code }, 'DEV OTP dispatched');
  }
}

/**
 * Placeholder sender for local development until EMAIL_API_KEY is wired.
 * Never logs reset links in production.
 */
export class DevEmailSender implements EmailSender {
  constructor(
    private readonly logger: Logger,
    private readonly isProduction: boolean
  ) {}

  async sendPasswordReset(email: string, resetUrl: string): Promise<void> {
    if (this.isProduction) {
      throw new Error('Email provider is not configured for production');
    }
    this.logger.info({ email, devResetUrl: resetUrl }, 'DEV password reset dispatched');
  }
}

function maskPhone(phone: string): string {
  if (phone.length < 4) return '****';
  return `${'*'.repeat(phone.length - 4)}${phone.slice(-4)}`;
}
