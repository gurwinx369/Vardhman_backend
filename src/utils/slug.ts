import type { SchoolBoard } from '@prisma/client';

export const BOARD_LABELS: Record<SchoolBoard, string> = {
  CBSE: 'CBSE (Central Board of Secondary Education)',
  ICSE: 'ICSE / ISC (Council for the Indian School Cert.)',
  STATE: 'State Education Board',
  CAMBRIDGE: 'Cambridge Assessment International (CAIE)',
  IB: 'International Baccalaureate (IB)',
};

export function toSlug(text: string): string {
  const slug = text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'school';
}

const GENERIC_SUFFIXES =
  /\b(public school|senior secondary school|high school|international school|convent school|academy|vidyalaya|school)\b/gi;

export function generateShortName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= 18) return trimmed;

  const stripped = trimmed
    .replace(GENERIC_SUFFIXES, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (stripped.length >= 2 && stripped.length <= 24) return stripped;
  return trimmed.slice(0, 18).trim();
}
