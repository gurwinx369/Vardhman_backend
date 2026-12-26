import { z } from 'zod';
import { getConfig } from '../config/unifiedConfig';

const DEV_HTTP_HOSTS = new Set(['localhost', '127.0.0.1', '10.0.2.2']);

/**
 * Validates image URLs for product photos, school logos, and banners.
 * - Production: strictly https:// only.
 * - Non-production (dev/test): also permits http:// loopback/emulator hosts
 *   so the local private-bucket image proxy works (localhost, 127.0.0.1, 10.0.2.2).
 */
export function isAllowedImageUrl(value: string, isProduction: boolean): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  if (parsed.protocol === 'https:') {
    return true;
  }

  if (parsed.protocol === 'http:' && !isProduction) {
    return DEV_HTTP_HOSTS.has(parsed.hostname.toLowerCase());
  }

  return false;
}

export function createImageUrlSchema(label = 'Image URL') {
  return z
    .string()
    .trim()
    .max(1000)
    .refine(
      (value) => {
        let protocol: string;
        try {
          protocol = new URL(value).protocol;
        } catch {
          return false;
        }
        if (protocol === 'https:') {
          return true;
        }
        if (protocol === 'http:') {
          return isAllowedImageUrl(value, getConfig().isProduction);
        }
        return false;
      },
      { message: `${label} must be a valid https:// URL` }
    );
}
