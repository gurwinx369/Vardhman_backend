import dotenv from 'dotenv';
import * as Sentry from '@sentry/node';

// Load .env before reading config/DSN (must stay first import in server.ts)
dotenv.config();

const dsn = process.env.SENTRY_DSN?.trim();
const env = process.env.NODE_ENV || 'development';

if (dsn) {
  Sentry.init({
    dsn,
    environment: env,
    tracesSampleRate: env === 'production' ? 0.1 : 1.0,
    beforeSend(event) {
      if (event.request?.headers) {
        delete event.request.headers.authorization;
        delete event.request.headers.cookie;
        delete event.request.headers['x-api-key'];
        delete event.request.headers['x-razorpay-signature'];
      }
      return event;
    },
  });
}

export { Sentry };
