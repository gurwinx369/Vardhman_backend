import { randomBytes } from 'crypto';

function token(input: string, maxLen: number): string {
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]+/g, '');
  return (cleaned || 'GEN').slice(0, maxLen);
}

/**
 * Generates a unique server-side SKU. Client-supplied SKUs are never trusted.
 */
export function generateSku(schoolCode: string | null, categorySlug: string, size: string): string {
  const sch = schoolCode ? token(schoolCode, 4) : 'UNI';
  const cat = token(categorySlug, 4);
  const sz = token(size, 4);
  const rand = randomBytes(2).toString('hex').toUpperCase();
  return `VSU-${sch}-${cat}-${sz}-${rand}`;
}
