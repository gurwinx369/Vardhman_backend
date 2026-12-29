import { describe, expect, it, vi } from 'vitest';
import type { DevicePushToken } from '@prisma/client';
import type { DeviceStore } from '../../repositories/DeviceRepository';
import { DeviceService } from '../../services/deviceService';

describe('DeviceService', () => {
  it('registers, reassigns, and deactivates push tokens scoped by userId', async () => {
    const rows = new Map<string, DevicePushToken>();
    const store: DeviceStore = {
      upsertToken: vi.fn(async (input) => {
        const row: DevicePushToken = {
          id: 'tok-1',
          userId: input.userId,
          token: input.token,
          platform: input.platform,
          deviceLabel: input.deviceLabel ?? null,
          active: true,
          lastSeenAt: new Date(),
          createdAt: new Date(),
        };
        rows.set(input.token, row);
        return row;
      }),
      deactivateToken: vi.fn(async (userId, token) => {
        const r = rows.get(token);
        if (r && r.userId === userId) r.active = false;
      }),
      deactivateAllForUser: vi.fn(async (userId) => {
        for (const r of rows.values()) {
          if (r.userId === userId) r.active = false;
        }
      }),
      listActiveTokensForUser: vi.fn(async (userId) =>
        [...rows.values()].filter((r) => r.userId === userId && r.active).map((r) => r.token)
      ),
      listActiveTokensForStaff: vi.fn(async () => []),
      deactivateByTokens: vi.fn(async (tokens) => {
        for (const t of tokens) {
          const r = rows.get(t);
          if (r) r.active = false;
        }
      }),
    };

    const service = new DeviceService(store);
    const res = await service.registerToken('user-a', {
      token: 'fcm_token_valid_1234567890',
      platform: 'android',
      deviceLabel: 'Admin Phone',
    });
    expect(res).toEqual({ registered: true });

    // User B cannot deactivate User A's token
    await service.unregisterToken('user-b', 'fcm_token_valid_1234567890');
    expect(rows.get('fcm_token_valid_1234567890')?.active).toBe(true);

    // User A can deactivate own token
    await service.unregisterToken('user-a', 'fcm_token_valid_1234567890');
    expect(rows.get('fcm_token_valid_1234567890')?.active).toBe(false);

    // Re-registering and calling deactivateUserTokens clears all
    await service.registerToken('user-a', {
      token: 'fcm_token_valid_1234567890',
      platform: 'android',
    });
    await service.deactivateUserTokens('user-a');
    expect(rows.get('fcm_token_valid_1234567890')?.active).toBe(false);
  });
});
