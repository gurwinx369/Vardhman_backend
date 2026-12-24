import { describe, expect, it } from 'vitest';
import { buildPagination } from '../../utils/pagination';
import { paginationQuerySchema } from '../../validators/pagination.schema';

describe('pagination', () => {
  it('computes defaults cleanly', () => {
    expect(buildPagination()).toEqual({ page: 1, limit: 20, skip: 0 });
  });

  it('computes skip offset and caps limit at 100', () => {
    expect(buildPagination(3, 25)).toEqual({ page: 3, limit: 25, skip: 50 });
    expect(buildPagination(1, 500)).toEqual({ page: 1, limit: 100, skip: 0 });
    expect(buildPagination(-2, 0)).toEqual({ page: 1, limit: 1, skip: 0 });
  });

  it('validates query params via Zod schema', () => {
    expect(paginationQuerySchema.parse({ page: '2', limit: '15' })).toEqual({
      page: 2,
      limit: 15,
    });
    expect(() => paginationQuerySchema.parse({ page: '0', limit: '10' })).toThrow();
    expect(() => paginationQuerySchema.parse({ page: '1', limit: '101' })).toThrow();
  });
});
