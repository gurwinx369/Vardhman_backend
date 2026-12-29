import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { DevicePushToken, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { DeviceService } from '../../services/deviceService';
import { DeviceController } from '../../controllers/DeviceController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type { DeviceStore } from '../../repositories/DeviceRepository';

function makeDevicesApp() {
  const secret = 'a'.repeat(40);
  const custA: User = {
    id: randomUUID(), name: 'Cust A', username: null, googleSub: null, emailVerifiedAt: null,
    phone: '+919876543210', email: null, role: 'customer', passwordHash: null, active: true,
    createdAt: new Date(), updatedAt: new Date(),
  };
  const staff: User = {
    id: randomUUID(), name: 'Staff', username: 'staff1', googleSub: null, emailVerifiedAt: null,
    phone: null, email: 'staff@v.test', role: 'staff', passwordHash: 'h', active: true,
    createdAt: new Date(), updatedAt: new Date(),
  };
  const users = [custA, staff];
  const tokens = new Map<string, DevicePushToken>();

  const store: DeviceStore = {
    upsertToken: async (input) => {
      const row: DevicePushToken = {
        id: randomUUID(),
        userId: input.userId,
        token: input.token,
        platform: input.platform,
        deviceLabel: input.deviceLabel ?? null,
        active: true,
        lastSeenAt: new Date(),
        createdAt: new Date(),
      };
      tokens.set(input.token, row);
      return row;
    },
    deactivateToken: async (userId, token) => {
      const r = tokens.get(token);
      if (r && r.userId === userId) r.active = false;
    },
    deactivateAllForUser: async () => undefined,
    listActiveTokensForUser: async () => [],
    listActiveTokensForStaff: async () => [],
    deactivateByTokens: async () => undefined,
  };

  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/vardhman',
    CORS_ORIGINS: 'https://shop.vardhman.test',
    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    OTP_HASH_SECRET: 'c'.repeat(40),
  });
  const authMiddleware = createAuthMiddleware(secret, {
    findActiveById: async (id) => users.find((u) => u.id === id) ?? null,
  });

  const app = createApp(config, {
    healthController: new HealthController(new HealthService({ ping: vi.fn().mockResolvedValue(true) })),
    authMiddleware,
    deviceController: new DeviceController(new DeviceService(store)),
  });

  return {
    app,
    tokens,
    tokCust: signAccessToken(custA.id, 'customer', secret, 900),
    tokStaff: signAccessToken(staff.id, 'staff', secret, 900),
  };
}

describe('Phase 4 Devices HTTP integration', () => {
  it('enforces auth, validates push token payload, and registers/unregisters tokens', async () => {
    const { app, tokens, tokCust, tokStaff } = makeDevicesApp();

    // Unauth -> 401
    expect((await request(app).post('/api/v1/devices/push-token').send({ token: 't'.repeat(24), platform: 'android' })).status).toBe(401);

    // Invalid payload -> 400
    expect(
      (await request(app).post('/api/v1/devices/push-token').set('Authorization', `Bearer ${tokStaff}`).send({ token: 'short', platform: 'android' })).status
    ).toBe(400);
    expect(
      (await request(app).post('/api/v1/devices/push-token').set('Authorization', `Bearer ${tokStaff}`).send({ token: 'valid_token_with_12345', platform: 'windows' })).status
    ).toBe(400);

    // Register staff android token -> 200
    const reg = await request(app)
      .post('/api/v1/devices/push-token')
      .set('Authorization', `Bearer ${tokStaff}`)
      .send({ token: 'fcm_staff_device_token_123456', platform: 'android', deviceLabel: 'Shop Phone' });
    expect(reg.status).toBe(200);
    expect(reg.body).toEqual({ registered: true });
    expect(tokens.get('fcm_staff_device_token_123456')?.active).toBe(true);

    // Customer cannot deactivate staff token
    const badDel = await request(app)
      .delete('/api/v1/devices/push-token')
      .set('Authorization', `Bearer ${tokCust}`)
      .send({ token: 'fcm_staff_device_token_123456' });
    expect(badDel.status).toBe(204);
    expect(tokens.get('fcm_staff_device_token_123456')?.active).toBe(true);

    // Staff deactivates own token
    const okDel = await request(app)
      .delete('/api/v1/devices/push-token')
      .set('Authorization', `Bearer ${tokStaff}`)
      .send({ token: 'fcm_staff_device_token_123456' });
    expect(okDel.status).toBe(204);
    expect(tokens.get('fcm_staff_device_token_123456')?.active).toBe(false);
  });
});
