import type { InventoryStore, LowStockItemRow } from '../repositories/InventoryRepository';
import type { CacheRevalidator } from './cacheRevalidator';
import type { EventNotifier } from './notificationService';
import type { AuditLogger } from './auditService';
import { Sentry } from '../instrument';
import type { AdjustStockInput, LowStockQuery } from '../validators/inventory.schema';
import { buildPagination } from '../utils/pagination';

export interface StockAdjustmentResponse {
  id: string;
  variantId: string;
  delta: number;
  reason: string;
  orderId: string | null;
  actorId: string | null;
  stock: number;
  reserved: number;
  available: number;
  createdAt: string;
}

export class InventoryService {
  constructor(
    private readonly inventoryStore: InventoryStore,
    private readonly cacheRevalidator?: CacheRevalidator,
    private readonly notifier?: Pick<EventNotifier, 'notifyLowStockIfNeeded'>,
    private readonly auditLogger?: AuditLogger
  ) {}

  async adjustStock(
    variantId: string,
    input: AdjustStockInput,
    actorId: string
  ): Promise<StockAdjustmentResponse> {
    const result = await this.inventoryStore.adjustStock(
      variantId,
      input.delta,
      input.reason,
      actorId
    );
    await this.cacheRevalidator?.revalidate(['products']);
    if (this.notifier) {
      await this.notifier.notifyLowStockIfNeeded(variantId).catch((err) => {
        Sentry.captureException(err, { extra: { variantId, hook: 'notifyLowStockIfNeeded' } });
      });
    }
    if (this.auditLogger) {
      await this.auditLogger.log({
        actorId,
        action: 'STOCK_ADJUSTED',
        entity: 'variant',
        entityId: variantId,
        before: { stock: result.stock - result.movement.delta, reserved: result.reserved },
        after: { stock: result.stock, reserved: result.reserved, delta: input.delta, reason: input.reason },
      });
    }

    return {
      id: result.movement.id,
      variantId: result.movement.variantId,
      delta: result.movement.delta,
      reason: result.movement.reason,
      orderId: result.movement.orderId,
      actorId: result.movement.actorId,
      stock: result.stock,
      reserved: result.reserved,
      available: Math.max(0, result.stock - result.reserved),
      createdAt: result.movement.createdAt.toISOString(),
    };
  }

  async listLowStock(query: LowStockQuery): Promise<{ items: LowStockItemRow[]; total: number }> {
    const { skip, limit } = buildPagination(query.page, query.limit);
    return this.inventoryStore.listLowStock(skip, limit);
  }
}
