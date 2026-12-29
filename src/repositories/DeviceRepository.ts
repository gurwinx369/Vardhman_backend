import type { DevicePushToken, PrismaClient, PushPlatform } from '@prisma/client';

export interface DeviceStore {
  upsertToken(input: {
    userId: string;
    token: string;
    platform: PushPlatform;
    deviceLabel?: string;
  }): Promise<DevicePushToken>;
  deactivateToken(userId: string, token: string): Promise<void>;
  deactivateAllForUser(userId: string): Promise<void>;
  listActiveTokensForUser(userId: string): Promise<string[]>;
  listActiveTokensForStaff(): Promise<string[]>;
  deactivateByTokens(tokens: string[]): Promise<void>;
}

export class DeviceRepository implements DeviceStore {
  constructor(private readonly prisma: PrismaClient) {}

  upsertToken(input: {
    userId: string;
    token: string;
    platform: PushPlatform;
    deviceLabel?: string;
  }): Promise<DevicePushToken> {
    const now = new Date();
    return this.prisma.devicePushToken.upsert({
      where: { token: input.token },
      create: {
        userId: input.userId,
        token: input.token,
        platform: input.platform,
        deviceLabel: input.deviceLabel ?? null,
        active: true,
        lastSeenAt: now,
      },
      // Reassign to the latest authenticated user on shared devices
      update: {
        userId: input.userId,
        platform: input.platform,
        ...(input.deviceLabel !== undefined ? { deviceLabel: input.deviceLabel } : {}),
        active: true,
        lastSeenAt: now,
      },
    });
  }

  async deactivateToken(userId: string, token: string): Promise<void> {
    await this.prisma.devicePushToken.updateMany({
      where: { userId, token, active: true },
      data: { active: false },
    });
  }

  async deactivateAllForUser(userId: string): Promise<void> {
    await this.prisma.devicePushToken.updateMany({
      where: { userId, active: true },
      data: { active: false },
    });
  }

  async listActiveTokensForUser(userId: string): Promise<string[]> {
    const rows = await this.prisma.devicePushToken.findMany({
      where: { userId, active: true, user: { active: true } },
      select: { token: true },
    });
    return rows.map((r) => r.token);
  }

  async listActiveTokensForStaff(): Promise<string[]> {
    const rows = await this.prisma.devicePushToken.findMany({
      where: {
        active: true,
        user: { active: true, role: { in: ['staff', 'admin'] } },
      },
      select: { token: true },
    });
    return rows.map((r) => r.token);
  }

  async deactivateByTokens(tokens: string[]): Promise<void> {
    if (tokens.length === 0) return;
    await this.prisma.devicePushToken.updateMany({
      where: { token: { in: tokens } },
      data: { active: false },
    });
  }
}
