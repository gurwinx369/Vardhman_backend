import { describe, expect, it, vi } from 'vitest';
import {
  DashboardService,
  formatDiffPercent,
  getIstDayBoundaries,
} from '../../services/dashboardService';

describe('DashboardService', () => {
  it('computes Asia/Kolkata day boundaries around IST midnight accurately', () => {
    // 2026-12-23T19:00:00Z is 2026-12-24 00:30:00 IST
    const b = getIstDayBoundaries(new Date('2026-12-23T19:00:00Z'));
    expect(b.todayStart.toISOString()).toBe('2026-12-23T18:30:00.000Z');
    expect(b.tomorrowStart.toISOString()).toBe('2026-12-24T18:30:00.000Z');
    expect(b.yesterdayStart.toISOString()).toBe('2026-12-22T18:30:00.000Z');
  });

  it('formats diff percentages and computes capped targetPercent & rupee revenue', async () => {
    expect(formatDiffPercent(0, 0)).toBe('0%');
    expect(formatDiffPercent(5, 0)).toBe('New');
    expect(formatDiffPercent(15, 10)).toBe('+50%');
    expect(formatDiffPercent(8, 10)).toBe('-20%');

    const store = {
      getEligibleOrderStats: vi
        .fn()
        .mockResolvedValueOnce({ ordersCount: 6, revenuePaise: 300_000 }) // today ₹3000
        .mockResolvedValueOnce({ ordersCount: 4, revenuePaise: 200_000 }), // yesterday ₹2000
      getDashboardCounts: vi.fn().mockResolvedValue({
        activeSkus: 42,
        schoolsCount: 8,
        lowStockCount: 3,
        dailyRevenueTargetPaise: 250_000, // ₹2500 -> capped at 100%
        actionItemsCount: 5,
      }),
    };

    const service = new DashboardService(store);
    const summary = await service.getSummary(new Date('2026-12-24T06:00:00Z'));
    expect(summary).toEqual({
      ordersToday: 6,
      ordersDiff: '+50%',
      revenue: 3000,
      revenueDiff: '+50%',
      activeSkus: 42,
      schoolsCount: 8,
      lowStockCount: 3,
      targetPercent: 100,
      actionItemsCount: 5,
    });
  });
});
