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
  const users: Record<'customer' | 'customerB' | 'staffA' | 'staffB', User> = {
    customer: {
      id: randomUUID(), name: 'Cust', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543210', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    customerB: {
      id: randomUUID(), name: 'Cust B', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543211', email: null,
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
    {
      id: randomUUID(),
      audience: 'user',
      userId: users.customer.id,
      category: 'orders',
      type: 'order_confirmed',
      title: 'Order Accepted',
      body: 'Your order #VU-1001 has been accepted.',
      icon: 'check-circle',
      iconType: 'success',
      tags: ['Accepted', 'VU-1001'],
      meta: { orderId: 'ord-1001', orderNumber: 'VU-1001', statusLabel: 'Accepted', href: '/orders/ord-1001' },
      dedupeKey: null,
      createdAt: new Date(),
    },
    {
      id: randomUUID(),
      audience: 'user',
      userId: users.customer.id,
      category: 'system',
      type: 'new_school',
      title: 'New School Added',
      body: 'Uniforms for DPS are available.',
      icon: 'sparkles',
      iconType: 'info',
      tags: ["What's new"],
      meta: { statusLabel: "What's new", href: '/schools' },
      dedupeKey: null,
      createdAt: new Date(),
    },
    {
      id: randomUUID(),
      audience: 'user',
      userId: users.customerB.id,
      category: 'orders',
      type: 'order_placed',
      title: 'Order Placed',
      body: 'Customer B secret order.',
      icon: 'package',
      iconType: 'info',
      tags: ['Placed'],
      meta: { orderId: 'ord-b', statusLabel: 'Placed', href: '/orders/ord-b' },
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
        if ((n.audience === 'staff' || n.userId === userId) && !reads.has(`${n.id}:${userId}`)) {
          reads.add(`${n.id}:${userId}`);
          c++;
        }
      }
      return c;
    },
    listVisibleForCustomer: async (userId, category, skip, take) => {
      const visible = notifications.filter((n) => {
        if (n.audience !== 'user' || n.userId !== userId) return false;
        if (category === 'orders') return n.category === 'orders';
        if (category === 'news') return n.category === 'system';
        return true;
      });
      return {
        total: visible.length,
        items: visible.slice(skip, skip + take).map((n) => ({
          ...n,
          reads: reads.has(`${n.id}:${userId}`) ? [{ userId }] : [],
        })),
      };
    },
    findVisibleNotificationForCustomer: async (userId, id) =>
      notifications.find((n) => n.id === id && n.audience === 'user' && n.userId === userId) ?? null,
    markAllReadForCustomer: async (userId) => {
      let c = 0;
      for (const n of notifications) {
        if (n.audience === 'user' && n.userId === userId && !reads.has(`${n.id}:${userId}`)) {
          reads.add(`${n.id}:${userId}`);
          c++;
        }
      }
      return c;
    },
    deleteOneForCustomer: async (userId, id) => {
      const idx = notifications.findIndex((n) => n.id === id && n.audience === 'user' && n.userId === userId);
      if (idx === -1) return 0;
      notifications.splice(idx, 1);
      return 1;
    },
    deleteAllForCustomer: async (userId, category) => {
      let deleted = 0;
      for (let i = notifications.length - 1; i >= 0; i--) {
        const n = notifications[i];
        const matchCat =
          category === 'all' ||
          (category === 'orders' && n.category === 'orders') ||
          (category === 'news' && n.category === 'system');
        if (n.audience === 'user' && n.userId === userId && matchCat) {
          notifications.splice(i, 1);
          deleted++;
        }
      }
      return deleted;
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
    tokCustB: signAccessToken(users.customerB.id, 'customer', secret, 900),
    tokStaffA: signAccessToken(users.staffA.id, 'staff', secret, 900),
    tokStaffB: signAccessToken(users.staffB.id, 'staff', secret, 900),
    custId: users.customer.id,
    custBId: users.customerB.id,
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

  it('serves /api/v1/user/notifications with strict ownership, IDOR 404, staff isolation, and category filters', async () => {
    const { app, notifications, tokCust, tokCustB, custId, custBId } = makeNotificationsApp();
    const authA = `Bearer ${tokCust}`;
    const authB = `Bearer ${tokCustB}`;

    const staffNotif = notifications.find((n) => n.audience === 'staff')!;
    const custAOrderNotif = notifications.find((n) => n.userId === custId && n.category === 'orders')!;
    const custBNotif = notifications.find((n) => n.userId === custBId)!;

    // Unauthenticated rejected
    expect((await request(app).get('/api/v1/user/notifications')).status).toBe(401);
    expect((await request(app).delete(`/api/v1/user/notifications/${custAOrderNotif.id}`)).status).toBe(401);

    // Invalid category / UUID rejected
    expect((await request(app).get('/api/v1/user/notifications?category=bogus').set('Authorization', authA)).status).toBe(400);
    expect((await request(app).delete('/api/v1/user/notifications/not-a-uuid').set('Authorization', authA)).status).toBe(400);

    // Customer A sees ONLY their 2 rows (not staff, not Customer B)
    const listAll = await request(app).get('/api/v1/user/notifications').set('Authorization', authA);
    expect(listAll.status).toBe(200);
    expect(listAll.headers['x-total-count']).toBe('2');
    expect(listAll.body).toHaveLength(2);
    expect(listAll.body.some((n: { id: string }) => n.id === staffNotif.id)).toBe(false);
    expect(listAll.body.some((n: { id: string }) => n.id === custBNotif.id)).toBe(false);

    // Category filter: orders vs news
    const ordersRes = await request(app).get('/api/v1/user/notifications?category=orders').set('Authorization', authA);
    expect(ordersRes.body).toHaveLength(1);
    expect(ordersRes.body[0]).toMatchObject({
      id: custAOrderNotif.id,
      category: 'orders',
      type: 'order_confirmed',
      statusLabel: 'Accepted',
      group: 'today',
      href: '/orders/ord-1001',
    });

    const newsRes = await request(app).get('/api/v1/user/notifications?category=news').set('Authorization', authA);
    expect(newsRes.body).toHaveLength(1);
    expect(newsRes.body[0].category).toBe('news');

    // IDOR & staff isolation -> 404
    expect((await request(app).post(`/api/v1/user/notifications/${custBNotif.id}/read`).set('Authorization', authA)).status).toBe(404);
    expect((await request(app).delete(`/api/v1/user/notifications/${custBNotif.id}`).set('Authorization', authA)).status).toBe(404);
    expect((await request(app).post(`/api/v1/user/notifications/${staffNotif.id}/read`).set('Authorization', authA)).status).toBe(404);
    expect((await request(app).delete(`/api/v1/user/notifications/${staffNotif.id}`).set('Authorization', authA)).status).toBe(404);

    // Owner marks one read, then mark-all-read
    expect((await request(app).post(`/api/v1/user/notifications/${custAOrderNotif.id}/read`).set('Authorization', authA)).status).toBe(200);
    const markAll = await request(app).post('/api/v1/user/notifications/mark-all-read').set('Authorization', authA);
    expect(markAll.status).toBe(200);
    expect(markAll.body).toEqual({ marked: 1 });

    // Owner deletes one -> 204
    expect((await request(app).delete(`/api/v1/user/notifications/${custAOrderNotif.id}`).set('Authorization', authA)).status).toBe(204);
    expect((await request(app).delete(`/api/v1/user/notifications/${custAOrderNotif.id}`).set('Authorization', authA)).status).toBe(404);

    // Delete remaining news tab -> 1 deleted, staff & Customer B untouched
    const delNews = await request(app).delete('/api/v1/user/notifications?category=news').set('Authorization', authA);
    expect(delNews.status).toBe(200);
    expect(delNews.body).toEqual({ deleted: 1 });

    expect((await request(app).get('/api/v1/user/notifications').set('Authorization', authB)).body).toHaveLength(1);
    expect(notifications.filter((n) => n.audience === 'staff')).toHaveLength(2);
  });
});
