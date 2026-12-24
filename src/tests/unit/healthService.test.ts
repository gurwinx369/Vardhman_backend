import { describe, expect, it, vi } from 'vitest';
import { HealthService } from '../../services/healthService';

describe('HealthService', () => {
  it('returns ok/up when DB ping succeeds', async () => {
    const repo = { ping: vi.fn().mockResolvedValue(true) };
    const service = new HealthService(repo);
    const report = await service.check();

    expect(report.status).toBe('ok');
    expect(report.db).toBe('up');
    expect(typeof report.uptimeSec).toBe('number');
    expect(Number.isNaN(Date.parse(report.timestamp))).toBe(false);
  });

  it('returns degraded/down when DB ping fails', async () => {
    const repo = { ping: vi.fn().mockResolvedValue(false) };
    const service = new HealthService(repo);
    const report = await service.check();

    expect(report.status).toBe('degraded');
    expect(report.db).toBe('down');
  });
});
