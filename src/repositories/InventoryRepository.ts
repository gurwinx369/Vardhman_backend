import type { Prisma, PrismaClient, StockMovement } from '@prisma/client';
import { AppError } from '../utils/AppError';

export interface StockAdjustmentResult {
  movement: StockMovement;
  stock: number;
  reserved: number;
}

export interface LowStockItemRow {
  id: string;
  variantId: string;
  name: string;
  school: string;
  size: string;
  unitsLeft: number;
}

export interface StockReserveItem {
  variantId: string;
  qty: number;
}

export interface InventoryStore {
  adjustStock(
    variantId: string,
    delta: number,
    reason: string,
    actorId: string
  ): Promise<StockAdjustmentResult>;
  listLowStock(skip: number, take: number): Promise<{ items: LowStockItemRow[]; total: number }>;
}

/**
 * Sorts items deterministically by variantId to avoid PostgreSQL deadlocks
 * when concurrent multi-item transactions lock overlapping variants.
 */
export function sortReservationItems(items: StockReserveItem[]): StockReserveItem[] {
  const merged = new Map<string, number>();
  for (const item of items) {
    if (!Number.isInteger(item.qty) || item.qty <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Reservation qty must be a positive integer');
    }
    merged.set(item.variantId, (merged.get(item.variantId) ?? 0) + item.qty);
  }
  return [...merged.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([variantId, qty]) => ({ variantId, qty }));
}

/**
 * Atomically reserves stock inside an existing Prisma transaction.
 * Throws 409 OUT_OF_STOCK if any variant lacks sufficient available stock (stock - reserved).
 */
export async function reserveStock(
  tx: Prisma.TransactionClient,
  items: StockReserveItem[]
): Promise<void> {
  const ordered = sortReservationItems(items);
  for (const item of ordered) {
    const updated = await tx.$executeRaw`
      UPDATE "product_variants"
      SET "reserved" = "reserved" + ${item.qty},
          "updated_at" = NOW()
      WHERE "id" = ${item.variantId}::uuid
        AND ("stock" - "reserved") >= ${item.qty}
    `;
    if (updated === 0) {
      const exists = await tx.productVariant.findUnique({
        where: { id: item.variantId },
        select: { id: true, size: true, stock: true, reserved: true, product: { select: { deletedAt: true, draft: true } } },
      });
      if (!exists || exists.product.deletedAt) {
        throw new AppError(404, 'NOT_FOUND', `Variant not found: ${item.variantId}`);
      }
      const available = Math.max(0, exists.stock - exists.reserved);
      throw new AppError(
        409,
        'OUT_OF_STOCK',
        `Only ${available} left in size ${exists.size}`
      );
    }
  }
}

/**
 * Releases previously reserved stock (payment timeout / pre-ship cancel).
 */
export async function releaseReservedStock(
  tx: Prisma.TransactionClient,
  items: StockReserveItem[]
): Promise<void> {
  const ordered = sortReservationItems(items);
  for (const item of ordered) {
    const updated = await tx.$executeRaw`
      UPDATE "product_variants"
      SET "reserved" = "reserved" - ${item.qty},
          "updated_at" = NOW()
      WHERE "id" = ${item.variantId}::uuid
        AND "reserved" >= ${item.qty}
    `;
    if (updated === 0) {
      throw new AppError(
        409,
        'OUT_OF_STOCK',
        `Cannot release reserved stock for variant ${item.variantId}`
      );
    }
  }
}

/**
 * Deducts both stock and reserved when an order ships and appends immutable stock_movements rows.
 */
export async function deductReservedOnShip(
  tx: Prisma.TransactionClient,
  items: StockReserveItem[],
  orderId: string,
  actorId: string | null
): Promise<void> {
  const ordered = sortReservationItems(items);
  for (const item of ordered) {
    const updated = await tx.$executeRaw`
      UPDATE "product_variants"
      SET "stock" = "stock" - ${item.qty},
          "reserved" = "reserved" - ${item.qty},
          "updated_at" = NOW()
      WHERE "id" = ${item.variantId}::uuid
        AND "stock" >= ${item.qty}
        AND "reserved" >= ${item.qty}
    `;
    if (updated === 0) {
      throw new AppError(
        409,
        'OUT_OF_STOCK',
        `Insufficient reserved stock to ship variant ${item.variantId}`
      );
    }

    await tx.stockMovement.create({
      data: {
        variantId: item.variantId,
        delta: -item.qty,
        reason: 'Order shipped',
        orderId,
        actorId,
      },
    });
  }
}

export class InventoryRepository implements InventoryStore {
  constructor(private readonly prisma: PrismaClient) {}

  async adjustStock(
    variantId: string,
    delta: number,
    reason: string,
    actorId: string
  ): Promise<StockAdjustmentResult> {
    return this.prisma.$transaction(async (tx) => {
      // Ensure variant belongs to a non-deleted product
      const existing = await tx.productVariant.findUnique({
        where: { id: variantId },
        select: {
          id: true,
          size: true,
          stock: true,
          reserved: true,
          product: { select: { deletedAt: true } },
        },
      });
      if (!existing || existing.product.deletedAt) {
        throw new AppError(404, 'NOT_FOUND', 'Variant not found');
      }

      if (delta > 0) {
        await tx.$executeRaw`
          UPDATE "product_variants"
          SET "stock" = "stock" + ${delta},
              "updated_at" = NOW()
          WHERE "id" = ${variantId}::uuid
        `;
      } else {
        const decrease = Math.abs(delta);
        const updated = await tx.$executeRaw`
          UPDATE "product_variants"
          SET "stock" = "stock" - ${decrease},
              "updated_at" = NOW()
          WHERE "id" = ${variantId}::uuid
            AND ("stock" - "reserved") >= ${decrease}
        `;
        if (updated === 0) {
          const fresh = await tx.productVariant.findUnique({
            where: { id: variantId },
            select: { stock: true, reserved: true, size: true },
          });
          const available = fresh ? Math.max(0, fresh.stock - fresh.reserved) : 0;
          throw new AppError(
            409,
            'OUT_OF_STOCK',
            `Cannot reduce stock by ${decrease}; only ${available} unreserved units available in size ${existing.size}`
          );
        }
      }

      const movement = await tx.stockMovement.create({
        data: {
          variantId,
          delta,
          reason,
          actorId,
        },
      });

      const updatedVariant = await tx.productVariant.findUniqueOrThrow({
        where: { id: variantId },
        select: { stock: true, reserved: true },
      });

      return {
        movement,
        stock: updatedVariant.stock,
        reserved: updatedVariant.reserved,
      };
    });
  }

  async listLowStock(skip: number, take: number): Promise<{ items: LowStockItemRow[]; total: number }> {
    const countRows = await this.prisma.$queryRaw<Array<{ total: bigint }>>`
      SELECT COUNT(*)::bigint AS total
      FROM "product_variants" pv
      INNER JOIN "products" p ON p."id" = pv."product_id"
      WHERE p."deleted_at" IS NULL
        AND (pv."stock" - pv."reserved") <= pv."low_stock_threshold"
    `;
    const total = Number(countRows[0]?.total ?? 0);

    const rows = await this.prisma.$queryRaw<
      Array<{
        variant_id: string;
        name: string;
        school_short: string | null;
        size: string;
        units_left: number;
      }>
    >`
      SELECT
        pv."id" AS variant_id,
        p."name" AS name,
        s."short_name" AS school_short,
        pv."size" AS size,
        (pv."stock" - pv."reserved")::int AS units_left
      FROM "product_variants" pv
      INNER JOIN "products" p ON p."id" = pv."product_id"
      LEFT JOIN "schools" s ON s."id" = p."school_id"
      WHERE p."deleted_at" IS NULL
        AND (pv."stock" - pv."reserved") <= pv."low_stock_threshold"
      ORDER BY (pv."stock" - pv."reserved") ASC, p."name" ASC, pv."size_sort_order" ASC
      LIMIT ${take}
      OFFSET ${skip}
    `;

    return {
      total,
      items: rows.map((r) => ({
        id: r.variant_id,
        variantId: r.variant_id,
        name: r.name,
        school: r.school_short ?? 'Universal',
        size: r.size,
        unitsLeft: Number(r.units_left),
      })),
    };
  }
}
