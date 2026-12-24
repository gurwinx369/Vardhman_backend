import type { DashboardStore } from '../repositories/DashboardRepository';
import { paiseToRupees } from '../utils/money';

export interface DashboardSummaryDto {
  ordersToday: number;
  ordersDiff: string;
  revenue: number;
  revenueDiff: string;
  activeSkus: number;
  schoolsCount: number;
  lowStockCount: number;
  targetPercent: number;
  actionItemsCount: number;
}

const IST_DATE_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Returns UTC Date boundaries for today and yesterday in Asia/Kolkata (IST, fixed +05:30).
 */
export function getIstDayBoundaries(now: Date = new Date()): {
  todayStart: Date;
  tomorrowStart: Date;
  yesterdayStart: Date;
} {
  const istDateKey = IST_DATE_FMT.format(now); // YYYY-MM-DD
  const todayStart = new Date(`${istDateKey}T00:00:00+05:30`);
  const dayMs = 24 * 60 * 60 * 1000;
  return {
    todayStart,
    tomorrowStart: new Date(todayStart.getTime() + dayMs),
    yesterdayStart: new Date(todayStart.getTime() - dayMs),
  };
}

export function formatDiffPercent(today: number, yesterday: number): string {
  if (yesterday <= 0) {
    return today > 0 ? 'New' : '0%';
  }
  const pct = Math.round(((today - yesterday) / yesterday) * 100);
  if (pct > 0) return `+${pct}%`;
  return `${pct}%`;
}

export class DashboardService {
  constructor(private readonly store: DashboardStore) {}

  async getSummary(now: Date = new Date()): Promise<DashboardSummaryDto> {
    const { todayStart, tomorrowStart, yesterdayStart } = getIstDayBoundaries(now);
    const [todayStats, yesterdayStats, counts] = await Promise.all([
      this.store.getEligibleOrderStats(todayStart, tomorrowStart),
      this.store.getEligibleOrderStats(yesterdayStart, todayStart),
      this.store.getDashboardCounts(),
    ]);

    const targetPercent =
      counts.dailyRevenueTargetPaise > 0
        ? Math.min(
            100,
            Math.round((todayStats.revenuePaise / counts.dailyRevenueTargetPaise) * 100)
          )
        : 0;

    return {
      ordersToday: todayStats.ordersCount,
      ordersDiff: formatDiffPercent(todayStats.ordersCount, yesterdayStats.ordersCount),
      revenue: paiseToRupees(todayStats.revenuePaise),
      revenueDiff: formatDiffPercent(todayStats.revenuePaise, yesterdayStats.revenuePaise),
      activeSkus: counts.activeSkus,
      schoolsCount: counts.schoolsCount,
      lowStockCount: counts.lowStockCount,
      targetPercent,
      actionItemsCount: counts.actionItemsCount,
    };
  }
}
