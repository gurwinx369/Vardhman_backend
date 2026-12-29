import type { DeviceStore } from '../repositories/DeviceRepository';
import type { RegisterPushTokenInput } from '../validators/device.schema';

export class DeviceService {
  constructor(private readonly store: DeviceStore) {}

  async registerToken(
    userId: string,
    input: RegisterPushTokenInput
  ): Promise<{ registered: true }> {
    await this.store.upsertToken({
      userId,
      token: input.token,
      platform: input.platform,
      deviceLabel: input.deviceLabel,
    });
    return { registered: true };
  }

  async unregisterToken(userId: string, token: string): Promise<void> {
    await this.store.deactivateToken(userId, token);
  }

  async deactivateUserTokens(userId: string): Promise<void> {
    await this.store.deactivateAllForUser(userId);
  }
}
