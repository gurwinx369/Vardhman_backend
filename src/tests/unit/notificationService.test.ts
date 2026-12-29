import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import type { Notification, OutboundMessage } from '@prisma/client';
import type { NotificationStore, NotificationWithRead } from '../../repositories/NotificationRepository';
import {
  DevNotificationSender,
  maskEmail,
  maskPhone,
  type NotificationMessageSender,
} from '../../services/notificationSender';
import {
  NotificationService,
  classifyIstGroup,
  computeRetryDelayMs,
} from '../../services/notificationService';

const silentLogger = pino({ level: 'silent' });

function createHarness(senderOverride?: NotificationMessageSender) {
  const notifications: Notification[] = [];
  const reads = new Set<string>(); // `${notificationId}:${userId}`
  const outbox: OutboundMessage[] = [];
  const orderCtx = {
    id: randomUUID(),
    userId: randomUUID(),
    number: 'VU-3001',
    totalPaise: 90_000,
    status: 'placed',
    schoolShort: 'DPS',
    customerPhone: '+919876543210' as string | null,
    customerEmail: 'parent@test.com' as string | null,
    customerName: 'Parent A',
  };

  const store: NotificationStore = {
    createNotificationIfNew: vi.fn(async (input) => {
      if (input.dedupeKey && notifications.some((n) => n.dedupeKey === input.dedupeKey)) {
        return null;
      }
      const n: Notification = {
        id: randomUUID(),
        audience: input.audience,
        userId: input.userId ?? null,
        category: input.category,
        type: input.type,
        title: input.title,
        body: input.body,
        icon: input.icon,
        iconType: input.iconType,
        tags: input.tags,
        meta: (input.meta ?? {}) as Notification['meta'],
        dedupeKey: input.dedupeKey ?? null,
        createdAt: new Date(),
      };
      notifications.push(n);
      return n;
    }),
    enqueueMessageIfNew: vi.fn(async (input) => {
      if (input.dedupeKey && outbox.some((m) => m.dedupeKey === input.dedupeKey)) {
        return null;
      }
      const m: OutboundMessage = {
        id: randomUUID(),
        channel: input.channel,
        recipient: input.recipient,
        template: input.template,
        payload: input.payload as OutboundMessage['payload'],
        dedupeKey: input.dedupeKey ?? null,
        status: 'pending',
        attempts: 0,
        maxAttempts: input.maxAttempts ?? 5,
        nextAttemptAt: new Date(),
        lastError: null,
        sentAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      outbox.push(m);
      return m;
    }),
    listVisibleForStaff: vi.fn(async (userId, skip, take): Promise<{ items: NotificationWithRead[]; total: number }> => {
      const visible = notifications.filter((n) => n.audience === 'staff' || n.userId === userId);
      return {
        total: visible.length,
        items: visible.slice(skip, skip + take).map((n) => ({
          ...n,
          reads: reads.has(`${n.id}:${userId}`) ? [{ userId }] : [],
        })),
      };
    }),
    findVisibleNotificationForStaff: vi.fn(async (userId, id) =>
      notifications.find((n) => n.id === id && (n.audience === 'staff' || n.userId === userId)) ?? null
    ),
    markOneRead: vi.fn(async (notificationId, userId) => {
      reads.add(`${notificationId}:${userId}`);
    }),
    markAllRead: vi.fn(async (userId) => {
      let count = 0;
      for (const n of notifications) {
        if ((n.audience === 'staff' || n.userId === userId) && !reads.has(`${n.id}:${userId}`)) {
          reads.add(`${n.id}:${userId}`);
          count++;
        }
      }
      return count;
    }),
    claimPendingMessages: vi.fn(async (limit) => {
      const claimed: OutboundMessage[] = [];
      for (const m of outbox) {
        if (claimed.length >= limit) break;
        if ((m.status === 'pending' || m.status === 'failed') && m.attempts < m.maxAttempts) {
          m.status = 'processing';
          m.attempts += 1;
          claimed.push({ ...m });
        }
      }
      return claimed;
    }),
    markMessageSent: vi.fn(async (id) => {
      const m = outbox.find((x) => x.id === id)!;
      m.status = 'sent';
      m.sentAt = new Date();
    }),
    markMessageFailed: vi.fn(async (input) => {
      const m = outbox.find((x) => x.id === input.id)!;
      m.status = input.status;
      m.nextAttemptAt = input.nextAttemptAt;
      m.lastError = input.lastError;
    }),
    findOrderContext: vi.fn(async () => orderCtx),
    findLowStockVariantContext: vi.fn(async () => ({
      variantId: 'var-1',
      productName: 'White Shirt',
      schoolShort: 'DPS',
      size: '26',
      stock: 4,
      reserved: 1,
      lowStockThreshold: 5,
    })),
    findExchangeContext: vi.fn(async () => ({
      id: 'ex-1',
      orderNumber: 'VU-3001',
      customerName: 'Parent A',
      itemName: 'White Shirt',
      fromSize: '26',
      toSize: '28',
      qty: 1,
    })),
  };

  const sender = senderOverride ?? new DevNotificationSender(silentLogger, false);
  const service = new NotificationService(store, sender, silentLogger);
  return { notifications, outbox, orderCtx, store, sender, service };
}

describe('NotificationService', () => {
  it('classifies IST day groups accurately around Asia/Kolkata midnight', () => {
    // 2026-12-23T19:00:00Z = 2026-12-24T00:30:00 IST
    const now = new Date('2026-12-24T04:00:00Z'); // 2026-12-24 09:30 IST
    expect(classifyIstGroup(new Date('2026-12-23T19:00:00Z'), now)).toBe('TODAY');
    // 2026-12-23T18:00:00Z = 2026-12-23T23:30:00 IST
    expect(classifyIstGroup(new Date('2026-12-23T18:00:00Z'), now)).toBe('YESTERDAY');
    expect(classifyIstGroup(new Date('2026-12-20T00:00:00Z'), now)).toBe('EARLIER');
  });

  it('isolates per-user reads, deduplicates alerts, and chooses SMS vs email channel', async () => {
    const h = createHarness();
    const staffA = randomUUID();
    const staffB = randomUUID();

    // Duplicate calls create only 1 staff alert + 1 SMS outbox row
    await h.service.notifyNewOrder(h.orderCtx.id);
    await h.service.notifyNewOrder(h.orderCtx.id);
    expect(h.notifications).toHaveLength(1);
    expect(h.outbox).toHaveLength(1);
    expect(h.outbox[0].channel).toBe('sms');

    // Low stock hourly bucket dedupe
    const ts = new Date('2026-12-24T05:10:00Z');
    await h.service.notifyLowStockIfNeeded('var-1', ts);
    await h.service.notifyLowStockIfNeeded('var-1', ts);
    expect(h.notifications).toHaveLength(2);

    // Exchange alert
    await h.service.notifyExchangeRequest('ex-1');
    expect(h.notifications).toHaveLength(3);

    // Per-user read state isolation
    await h.service.markRead(staffA, h.notifications[0].id);
    const listA = await h.service.listAdminNotifications(staffA, { page: 1, limit: 10 });
    const listB = await h.service.listAdminNotifications(staffB, { page: 1, limit: 10 });
    expect(listA.items.find((x) => x.id === h.notifications[0].id)?.read).toBe(true);
    expect(listB.items.find((x) => x.id === h.notifications[0].id)?.read).toBe(false);
    expect(listA.items[0].meta).toEqual({
      orderId: h.orderCtx.id,
      orderNumber: h.orderCtx.number,
    });

    // Email fallback when phone is null
    h.orderCtx.id = randomUUID();
    h.orderCtx.customerPhone = null;
    await h.service.notifyNewOrder(h.orderCtx.id);
    expect(h.outbox.at(-1)?.channel).toBe('email');

    // Skip safely when neither phone nor email exists
    h.orderCtx.id = randomUUID();
    h.orderCtx.customerEmail = null;
    const countBefore = h.outbox.length;
    await h.service.notifyNewOrder(h.orderCtx.id);
    expect(h.outbox).toHaveLength(countBefore);
  });

  it('retries with exponential backoff and moves exhausted messages to dead_letter', async () => {
    const failingSender: NotificationMessageSender = {
      send: vi.fn(async () => {
        throw new Error('SMS gateway timeout');
      }),
    };
    const h = createHarness(failingSender);
    await h.service.notifyNewOrder(h.orderCtx.id);

    expect(computeRetryDelayMs(1)).toBe(30_000);
    expect(computeRetryDelayMs(2)).toBe(120_000);

    const t0 = new Date('2026-12-24T00:00:00Z');
    for (let i = 1; i <= 4; i++) {
      const r = await h.service.processOutboxBatch(10, t0);
      expect(r.failed).toBe(1);
      expect(h.outbox[0].status).toBe('failed');
      expect(h.outbox[0].attempts).toBe(i);
    }

    const finalRes = await h.service.processOutboxBatch(10, t0);
    expect(finalRes.deadLettered).toBe(1);
    expect(h.outbox[0].status).toBe('dead_letter');
    expect(h.outbox[0].attempts).toBe(5);
  });

  it('prevents overlapping worker sweeps and masks PII / fails closed in production', async () => {
    const h = createHarness();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    vi.mocked(h.store.claimPendingMessages).mockImplementationOnce(async () => {
      await gate;
      return [];
    });

    const p1 = h.service.processOutboxBatch();
    const p2 = h.service.processOutboxBatch();
    expect(await p2).toEqual({ sent: 0, failed: 0, deadLettered: 0 });
    release();
    await p1;
    expect(h.store.claimPendingMessages).toHaveBeenCalledTimes(1);

    expect(maskPhone('+919876543210')).toBe('*********3210');
    expect(maskEmail('rakesh@vardhman.in')).toBe('ra***@vardhman.in');
    const prodSender = new DevNotificationSender(silentLogger, true);
    await expect(
      prodSender.send({ channel: 'sms', recipient: '+919876543210', template: 't', payload: {} })
    ).rejects.toThrow();
  });

  it('enqueues push without raw FCM tokens, resolves active tokens live, deactivates stale tokens, and retries transient push failures', async () => {
    const h = createHarness();
    const deviceStore = {
      listActiveTokensForStaff: vi.fn(async () => ['tok_staff_ok', 'tok_staff_dead']),
      listActiveTokensForUser: vi.fn(async () => ['tok_cust_web']),
      deactivateByTokens: vi.fn(async () => undefined),
    };
    const pushSender = {
      sendMulticast: vi
        .fn()
        .mockResolvedValueOnce({ sent: 1, invalidTokens: ['tok_staff_dead'] })
        .mockResolvedValueOnce({ sent: 1, invalidTokens: [] })
        .mockRejectedValueOnce(new Error('FCM 503')),
    };

    const svc = new NotificationService(h.store, h.sender, silentLogger, { deviceStore, pushSender });

    await svc.notifyNewOrder(h.orderCtx.id);
    const staffPushMsg = h.outbox.find((m) => m.channel === 'push' && m.recipient === 'staff:all');
    expect(staffPushMsg).toBeDefined();
    expect(JSON.stringify(staffPushMsg)).not.toContain('tok_staff_ok');

    await svc.notifyOrderStatusChanged(h.orderCtx.id, 'accepted', [], {
      deliveryDateTime: '2026-12-31T11:30:00.000Z',
      adminContactPhone: '+919876500001',
    });
    const custPushMsg = h.outbox.find((m) => m.channel === 'push' && m.recipient === `user:${h.orderCtx.userId}`);
    expect(custPushMsg).toBeDefined();

    // Process batch: staff push deactivates stale token, customer push succeeds
    const r1 = await svc.processOutboxBatch(20);
    expect(r1.sent).toBeGreaterThanOrEqual(3);
    expect(deviceStore.deactivateByTokens).toHaveBeenCalledWith(['tok_staff_dead']);

    // Transient FCM failure causes retry status 'failed'
    await svc.notifyOrderStatusChanged(h.orderCtx.id, 'shipped');
    const r2 = await svc.processOutboxBatch(20);
    expect(r2.failed).toBe(1);
    const shippedPush = h.outbox.find((m) => m.dedupeKey?.includes('shipped:push'));
    expect(shippedPush?.status).toBe('failed');
  });
});
