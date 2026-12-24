import type { PrismaClient } from '@prisma/client';

export interface DbHealthChecker {
  ping(): Promise<boolean>;
}

export class HealthRepository implements DbHealthChecker {
  constructor(private readonly prisma: PrismaClient) {}

  async ping(): Promise<boolean> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
