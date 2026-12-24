import type { Response } from 'express';
import type { PaginationParams } from '../types/api';
import { DEFAULT_LIMIT, DEFAULT_PAGE, MAX_LIMIT } from '../validators/pagination.schema';

export function buildPagination(page?: number, limit?: number): PaginationParams {
  const safePage = Math.max(1, Math.trunc(page ?? DEFAULT_PAGE));
  const safeLimit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(limit ?? DEFAULT_LIMIT)));
  return {
    page: safePage,
    limit: safeLimit,
    skip: (safePage - 1) * safeLimit,
  };
}

export function setTotalCountHeader(res: Response, total: number): void {
  res.setHeader('X-Total-Count', String(Math.max(0, Math.trunc(total))));
}
