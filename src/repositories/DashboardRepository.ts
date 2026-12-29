import type { PrismaClient } from '@prisma/client';

export interface DayRangeAggregate {
  ordersCount: number;
  revenuePaise: number;
}

export interface DashboardCounts {
  activeSkus: number;
  schoolsCount: number;
  lowStockCount: number;
  dailyRevenueTargetPaise: number;
  actionItemsCount: number;
}

export interface DashboardStore {
  getEligibleOrderStats(startInclusive: Date, endExclusive: Date): Promise<DayRangeAggregate>;
  getDashboardCounts(): Promise<DashboardCounts>;
}

export class DashboardRepository implements DashboardStore {
  constructor(private readonly prisma: PrismaClient) {}

  async getEligibleOrderStats(
    startInclusive: Date,
    endExclusive: Date
  ): Promise<DayRangeAggregate> {
    const agg = await this.prisma.order.aggregate({
      where: {
        createdAt: { gte: startInclusive, lt: endExclusive },
        status: { notIn: ['cancelled', 'rejected'] },
        OR: [{ paymentStatus: 'paid' }, { paymentMethod: 'cod' }],
      },
      _count: { id: true },
      _sum: { total: true },
    });
    return {
      ordersCount: agg._count.id,
      revenuePaise: agg._sum.total ?? 0,
    };
  }

  async getDashboardCounts(): Promise<DashboardCounts> {
    const [activeSkus, schoolsCount, lowStockRows, settings, placedOrders, openExchanges, manualRefunds] =
      await this.prisma.$transaction([
        this.prisma.productVariant.count({
          where: { product: { draft: false, deletedAt: null } },
        }),
        this.prisma.school.count({
          where: { deletedAt: null },
        }),
        this.prisma.$queryRaw<Array<{ total: bigint }>>`
          SELECT COUNT(*)::bigint AS total
          FROM "product_variants" pv
          INNER JOIN "products" p ON p."id" = pv."product_id"
          WHERE p."deleted_at" IS NULL
            AND (pv."stock" - pv."reserved") <= pv."low_stock_threshold"
        `,
        this.prisma.setting.findUnique({ where: { id: 1 } }),
        this.prisma.order.count({ where: { status: 'placed' } }),
        this.prisma.exchangeRequest.count({ where: { status: 'requested' } }),
        this.prisma.payment.count({ where: { needsManualRefund: true } }),
      ]);

    return {
      activeSkus,
      schoolsCount,
      lowStockCount: Number(lowStockRows[0]?.total ?? 0),
      dailyRevenueTargetPaise: settings?.dailyRevenueTarget ?? 0,
      actionItemsCount: placedOrders + openExchanges + manualRefunds,
    };
  }
}
