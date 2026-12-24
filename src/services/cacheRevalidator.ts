import type { Logger } from 'pino';
import { Sentry } from '../instrument';

export interface CacheRevalidator {
  revalidate(tags: string[]): Promise<void>;
}

export class NoopCacheRevalidator implements CacheRevalidator {
  async revalidate(_tags: string[]): Promise<void> {
    // Storefront cache revalidation webhook not configured
  }
}

/**
 * Calls the Next.js storefront's protected cache-refresh route after catalog mutations.
 * Non-blocking: failures are logged & reported to Sentry without failing the admin save.
 */
export class HttpCacheRevalidator implements CacheRevalidator {
  constructor(
    private readonly url: string,
    private readonly secret: string,
    private readonly logger: Logger
  ) {}

  async revalidate(tags: string[]): Promise<void> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(this.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-revalidate-secret': this.secret,
          },
          body: JSON.stringify({ tags }),
          signal: controller.signal,
        });
        if (!res.ok) {
          this.logger.warn({ status: res.status, tags }, 'Storefront cache refresh returned non-2xx');
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      Sentry.captureException(err);
      this.logger.warn({ err, tags }, 'Storefront cache refresh request failed');
    }
  }
}
