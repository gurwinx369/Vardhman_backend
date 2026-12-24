import type { DbHealthChecker } from '../repositories/HealthRepository';

export interface HealthReport {
  status: 'ok' | 'degraded';
  db: 'up' | 'down';
  uptimeSec: number;
  timestamp: string;
}

export class HealthService {
  constructor(private readonly healthRepository: DbHealthChecker) {}

  async check(): Promise<HealthReport> {
    const dbUp = await this.healthRepository.ping();
    return {
      status: dbUp ? 'ok' : 'degraded',
      db: dbUp ? 'up' : 'down',
      uptimeSec: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}
