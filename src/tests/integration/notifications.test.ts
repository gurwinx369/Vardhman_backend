import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import type { Notification, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { NotificationService } from '../../services/notificationService';
import { NotificationController } from '../../controllers/NotificationController';
import { DevNotificationSender } from '../../services/notificationSender';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type { NotificationStore } from '../../repositories/NotificationRepository';

const silentLogger = pino({ level: 'silent' });

function makeNotificationsApp() {
  const secret = 'a'.repeat(40);
  const users: Record<'customer' | 'staffA' | 'staffB', User> = {
    customer: {
      id: randomUUID(), name: 'Cust', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543210', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    staffA: {
      id: randomUUID(), name: 'Staff A', username: null, googleSub: null, emailVerifiedAt: null, phone: null, email: 'a@v.test',
      role: 'staff', passwordHash: 'h', active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    staffB: {
      id: randomUUID(), name: 'Staff B', username: null, googleSub: null, emailVerifiedAt: null, phone: null, email: 'b@v.test',
      role: 'staff', passwordHash: 'h', active: true, createdAt: new Date(), updatedAt: new Date(),
    },
  };

  const notifications: Notification[] = [
    {
      id: randomUUID(),
      audience: 'staff',
      userId: null,
      category: 'inventory',
      type: 'LOW_STOCK',
      title: 'Low stock alert',
      body: 'White Shirt (size 26) has 3 units left.',
      icon: 'alert-circle',
      iconType: 'warning',
      tags: ['Low stock', 'DPS'],
      meta: {},
      dedupeKey: null,
      createdAt: new Date(),
    },
    {
      id: randomUUID(),
      audience: 'staff',
      userId: null,
      category: 'orders',
      type: 'NEW_ORDER',
      title: 'New order VU-1001',
      body: 'Order placed.',
      icon: 'shopping-bag',
      iconType: 'info',
      tags: ['New order', 'DPS'],
      meta: {},
      dedupeKey: null,
      createdAt: new Date(),
    },
  ];
  const reads = new Set<string>();

  const store: NotificationStore = {
    createNotificationIfNew: async () => null,
    enqueueMessageIfNew: async () => null,
    listVisibleForStaff: async (userId, skip, take) => {
      const visible = notifications.filter((n) => n.audience === 'staff' || n.userId === userId);
      return {
        total: visible.length,
        items: visible.slice(skip, skip + take).map((n) => ({
          ...n,
          reads: reads.has(`${n.id}:${userId}`) ? [{ userId }] : [],
        })),
      };
    },
    findVisibleNotificationForStaff: async (userId, id) =>
      notifications.find((n) => n.id === id && (n.audience === 'staff' || n.userId === userId)) ?? null,
    markOneRead: async (notificationId, userId) => {
      reads.add(`${notificationId}:${userId}`);
    },
    markAllRead: async (userId) => {
      let c = 0;
      for (const n of notifications) {
        if (!reads.has(`${n.id}:${userId}`)) {
          reads.add(`${n.id}:${userId}`);
          c++;
        }
      }
      return c;
    },
    claimPendingMessages: async () => [],
    markMessageSent: async () => undefined,
    markMessageFailed: async () => undefined,
    findOrderContext: async () => null,
    findLowStockVariantContext: async () => null,
    findExchangeContext: async () => null,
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
    findActiveById: async (id) => Object.values(users).find((u) => u.id === id) ?? null,
  });
  const notificationController = new NotificationController(
    new NotificationService(store, new DevNotificationSender(silentLogger, false), silentLogger)
  );
  const app = createApp(config, {
    healthController: new HealthController(new HealthService({ ping: vi.fn().mockResolvedValue(true) })),
    authMiddleware,
    notificationController,
  });

  return {
    app,
    notifications,
    tokCust: signAccessToken(users.customer.id, 'customer', secret, 900),
    tokStaffA: signAccessToken(users.staffA.id, 'staff', secret, 900),
    tokStaffB: signAccessToken(users.staffB.id, 'staff', secret, 900),
  };
}

describe('Module 12 Notifications HTTP integration', () => {
  it('enforces auth (401), customer RBAC (403), and validation (400)', async () => {
    const { app, tokCust, tokStaffA } = makeNotificationsApp();
    const id = randomUUID();

    expect((await request(app).get('/api/v1/admin/notifications')).status).toBe(401);
    expect((await request(app).post(`/api/v1/admin/notifications/${id}/read`)).status).toBe(401);
    expect((await request(app).post('/api/v1/admin/notifications/mark-all-read')).status).toBe(401);

    expect((await request(app).get('/api/v1/admin/notifications').set('Authorization', `Bearer ${tokCust}`)).status).toBe(403);
    expect((await request(app).post(`/api/v1/admin/notifications/${id}/read`).set('Authorization', `Bearer ${tokCust}`)).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/notifications/mark-all-read').set('Authorization', `Bearer ${tokCust}`)).status).toBe(403);

    expect((await request(app).post('/api/v1/admin/notifications/not-a-uuid/read').set('Authorization', `Bearer ${tokStaffA}`)).status).toBe(400);
    expect((await request(app).post(`/api/v1/admin/notifications/${id}/read`).set('Authorization', `Bearer ${tokStaffA}`)).status).toBe(404);
  });

  it('returns canonical bare array + X-Total-Count and isolates read state per staff user', async () => {
    const { app, notifications, tokStaffA, tokStaffB } = makeNotificationsApp();
    const authA = `Bearer ${tokStaffA}`;
    const authB = `Bearer ${tokStaffB}`;

    const listRes = await request(app).get('/api/v1/admin/notifications').set('Authorization', authA);
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body)).toBe(true);
    expect(listRes.headers['x-total-count']).toBe('2');
    expect(listRes.body[0]).toMatchObject({
      id: notifications[0].id,
      category: 'inventory',
      type: 'LOW_STOCK',
      read: false,
      group: 'TODAY',
      icon: 'alert-circle',
      iconType: 'warning',
      title: 'Low stock alert',
      tags: ['Low stock', 'DPS'],
    });
    expect(typeof listRes.body[0].time).toBe('string');

    // Mark one read for Staff A
    const r1 = await request(app)
      .post(`/api/v1/admin/notifications/${notifications[0].id}/read`)
      .set('Authorization', authA);
    expect(r1.status).toBe(200);

    // Staff A sees [true, false], Staff B still sees [false, false]
    const listA2 = await request(app).get('/api/v1/admin/notifications').set('Authorization', authA);
    const listB2 = await request(app).get('/api/v1/admin/notifications').set('Authorization', authB);
    expect(listA2.body.map((n: { read: boolean }) => n.read)).toEqual([true, false]);
    expect(listB2.body.map((n: { read: boolean }) => n.read)).toEqual([false, false]);

    // Mark all read for Staff A
    const allRes = await request(app).post('/api/v1/admin/notifications/mark-all-read').set('Authorization', authA);
    expect(allRes.status).toBe(200);
    expect(allRes.body).toEqual({ marked: 1 });

    // Staff B still unread
    const listB3 = await request(app).get('/api/v1/admin/notifications').set('Authorization', authB);
    expect(listB3.body.map((n: { read: boolean }) => n.read)).toEqual([false, false]);
  });
});
