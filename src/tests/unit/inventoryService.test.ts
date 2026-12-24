import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import { sortReservationItems } from '../../repositories/InventoryRepository';
import { InventoryService } from '../../services/inventoryService';
import { AppError } from '../../utils/AppError';

describe('InventoryService & sortReservationItems', () => {
  it('merges duplicate variantIds and sorts deterministically to prevent deadlocks', () => {
    const idA = '00000000-0000-0000-0000-000000000001';
    const idB = '00000000-0000-0000-0000-000000000002';

    const sorted = sortReservationItems([
      { variantId: idB, qty: 2 },
      { variantId: idA, qty: 1 },
      { variantId: idB, qty: 3 },
    ]);

    expect(sorted).toEqual([
      { variantId: idA, qty: 1 },
      { variantId: idB, qty: 5 },
    ]);
  });

  it('rejects non-positive or float reservation qty', () => {
    expect(() => sortReservationItems([{ variantId: randomUUID(), qty: 0 }])).toThrow(AppError);
    expect(() => sortReservationItems([{ variantId: randomUUID(), qty: 1.5 }])).toThrow(AppError);
  });

  it('returns computed available stock and triggers cache refresh on adjustment', async () => {
    const variantId = randomUUID();
    const store = {
      adjustStock: vi.fn(async (_id, delta, reason, actorId) => ({
        movement: {
          id: randomUUID(),
          variantId,
          delta,
          reason,
          orderId: null,
          actorId,
          createdAt: new Date(),
        },
        stock: 25,
        reserved: 5,
      })),
      listLowStock: vi.fn(async () => ({ items: [], total: 0 })),
    };
    const cache = { revalidate: vi.fn(async () => undefined) };
    const service = new InventoryService(store, cache);

    const res = await service.adjustStock(
      variantId,
      { delta: 10, reason: 'Batch restock' },
      'admin-1'
    );
    expect(res.stock).toBe(25);
    expect(res.reserved).toBe(5);
    expect(res.available).toBe(20);
    expect(res.actorId).toBe('admin-1');
    expect(cache.revalidate).toHaveBeenCalledWith(['products']);
  });
});
