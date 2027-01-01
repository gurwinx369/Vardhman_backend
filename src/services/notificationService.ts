import type { Logger } from 'pino';
import { Sentry } from '../instrument';
import type {
  NotificationStore,
  NotificationWithRead,
} from '../repositories/NotificationRepository';
import {
  maskRecipient,
  type NotificationMessageSender,
} from './notificationSender';
import type { DeviceStore } from '../repositories/DeviceRepository';
import type { PushSender } from './pushSender';
import type {
  CustomerNotificationCategory,
  CustomerNotificationListQuery,
  NotificationListQuery,
} from '../validators/notification.schema';
import { AppError } from '../utils/AppError';
import { buildPagination } from '../utils/pagination';
import { paiseToRupees } from '../utils/money';

export interface NotificationDto {
  id: string;
  category: string;
  type: string;
  read: boolean;
  group: 'TODAY' | 'YESTERDAY' | 'EARLIER';
  icon: string;
  iconType: string;
  title: string;
  time: string;
  body: string;
  tags: string[];
  meta: Record<string, unknown> | null;
}

export interface CustomerNotificationDto {
  id: string;
  category: 'orders' | 'news';
  type: string;
  statusLabel: string;
  read: boolean;
  group: 'today' | 'yesterday' | 'earlier';
  title: string;
  message: string;
  time: string;
  href: string;
  orderId: string | null;
}

export interface OrderStatusNotificationExtra {
  deliveryDateTime?: string | null;
  adminContactPhone?: string | null;
  reason?: string | null;
}

export interface EventNotifier {
  notifyNewOrder(orderId: string): Promise<void>;
  notifyOrderStatusChanged(
    orderId: string,
    status: string,
    variantIds?: string[],
    extra?: OrderStatusNotificationExtra
  ): Promise<void>;
  notifyLowStockIfNeeded(variantId: string, now?: Date): Promise<void>;
  notifyExchangeRequest(exchangeId: string): Promise<void>;
}

const IST_DAY_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getIstDayKey(date: Date): string {
  return IST_DAY_FORMAT.format(date);
}

export function classifyIstGroup(createdAt: Date, now: Date = new Date()): 'TODAY' | 'YESTERDAY' | 'EARLIER' {
  const todayKey = getIstDayKey(now);
  const targetKey = getIstDayKey(createdAt);
  if (targetKey === todayKey) return 'TODAY';

  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  if (targetKey === getIstDayKey(yesterday)) return 'YESTERDAY';
  return 'EARLIER';
}

export function computeRetryDelayMs(attempts: number): number {
  const exp = Math.max(0, attempts - 1);
  return 30_000 * Math.pow(4, exp); // 30s, 2m, 8m, 32m, ...
}

function toNotificationDto(row: NotificationWithRead, now: Date): NotificationDto {
  return {
    id: row.id,
    category: row.category,
    type: row.type,
    read: row.reads.length > 0,
    group: classifyIstGroup(row.createdAt, now),
    icon: row.icon,
    iconType: row.iconType,
    title: row.title,
    time: row.createdAt.toISOString(),
    body: row.body,
    tags: row.tags,
    meta:
      row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
        ? (row.meta as Record<string, unknown>)
        : null,
  };
}

const IST_DELIVERY_FORMAT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

function formatCustomerDeliveryTime(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return IST_DELIVERY_FORMAT.format(d);
}

function sanitizeRelativeHref(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
  return trimmed;
}

const DEFAULT_STATUS_LABELS: Record<string, string> = {
  order_placed: 'Placed',
  order_confirmed: 'Accepted',
  order_rejected: 'Rejected',
  order_packed: 'Packed',
  order_shipped: 'Shipped',
  order_out_for_delivery: 'Out for delivery',
  order_delivered: 'Delivered',
  order_cancelled: 'Cancelled',
  new_school: "What's new",
  new_uniforms: 'New items',
};

function toCustomerNotificationDto(row: NotificationWithRead, now: Date): CustomerNotificationDto {
  const metaObj =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const orderId = typeof metaObj.orderId === 'string' ? metaObj.orderId : null;
  const fallbackHref = orderId ? `/orders/${orderId}` : row.category === 'orders' ? '/orders' : '/shop';
  const statusLabel =
    typeof metaObj.statusLabel === 'string' && metaObj.statusLabel.trim()
      ? metaObj.statusLabel.trim()
      : DEFAULT_STATUS_LABELS[row.type] ?? (row.category === 'orders' ? 'Order update' : "What's new");

  return {
    id: row.id,
    category: row.category === 'orders' ? 'orders' : 'news',
    type: row.type,
    statusLabel,
    read: row.reads.length > 0,
    group: classifyIstGroup(row.createdAt, now).toLowerCase() as 'today' | 'yesterday' | 'earlier',
    title: row.title,
    message: row.body,
    time: row.createdAt.toISOString(),
    href: sanitizeRelativeHref(metaObj.href, fallbackHref),
    orderId,
  };
}

function buildCustomerOrderNotification(
  orderNumber: string,
  status: string,
  extra?: OrderStatusNotificationExtra
): {
  type: string;
  title: string;
  body: string;
  icon: string;
  iconType: 'info' | 'warning' | 'success' | 'error';
  statusLabel: string;
} | null {
  switch (status) {
    case 'accepted': {
      const delivery = formatCustomerDeliveryTime(extra?.deliveryDateTime);
      const contact = extra?.adminContactPhone?.trim() || null;
      const parts = [`Your order #${orderNumber} has been accepted.`];
      if (delivery) parts.push(`Delivery: ${delivery}.`);
      if (contact) parts.push(`Shop contact: ${contact}.`);
      return {
        type: 'order_confirmed',
        title: 'Order Accepted',
        body: parts.join(' '),
        icon: 'check-circle',
        iconType: 'success',
        statusLabel: 'Accepted',
      };
    }
    case 'rejected': {
      const reason = extra?.reason?.trim();
      return {
        type: 'order_rejected',
        title: 'Order Rejected',
        body: reason
          ? `Order #${orderNumber} could not be accepted. Reason: ${reason}`
          : `Order #${orderNumber} could not be accepted.`,
        icon: 'x-circle',
        iconType: 'error',
        statusLabel: 'Rejected',
      };
    }
    case 'packed':
      return {
        type: 'order_packed',
        title: 'Order Packed',
        body: `Order #${orderNumber} has been packed and is ready for dispatch.`,
        icon: 'box',
        iconType: 'warning',
        statusLabel: 'Packed',
      };
    case 'shipped':
      return {
        type: 'order_shipped',
        title: 'Order Shipped',
        body: `Order #${orderNumber} has been shipped and is on the way.`,
        icon: 'truck',
        iconType: 'warning',
        statusLabel: 'Shipped',
      };
    case 'out-for-delivery':
      return {
        type: 'order_out_for_delivery',
        title: 'Out for Delivery',
        body: `Order #${orderNumber} is out for delivery.`,
        icon: 'truck',
        iconType: 'info',
        statusLabel: 'Out for delivery',
      };
    case 'delivered':
      return {
        type: 'order_delivered',
        title: 'Order Delivered',
        body: `Order #${orderNumber} has been delivered.`,
        icon: 'check-circle',
        iconType: 'success',
        statusLabel: 'Delivered',
      };
    case 'cancelled': {
      const reason = extra?.reason?.trim();
      return {
        type: 'order_cancelled',
        title: 'Order Cancelled',
        body: reason
          ? `Order #${orderNumber} was cancelled. Reason: ${reason}`
          : `Order #${orderNumber} was cancelled.`,
        icon: 'ban',
        iconType: 'info',
        statusLabel: 'Cancelled',
      };
    }
    default:
      return null;
  }
}

function hourBucket(date: Date): string {
  return date.toISOString().slice(0, 13); // YYYY-MM-DDTHH
}

export interface PushDependencies {
  deviceStore: Pick<
    DeviceStore,
    'listActiveTokensForStaff' | 'listActiveTokensForUser' | 'deactivateByTokens'
  >;
  pushSender: PushSender;
}

export class NotificationService implements EventNotifier {
  private workerInProgress = false;

  constructor(
    private readonly store: NotificationStore,
    private readonly sender: NotificationMessageSender,
    private readonly logger: Logger,
    private readonly pushDeps?: PushDependencies
  ) {}

  async listAdminNotifications(
    userId: string,
    query: NotificationListQuery,
    now: Date = new Date()
  ): Promise<{ items: NotificationDto[]; total: number }> {
    const pg = buildPagination(query.page, query.limit);
    const { items, total } = await this.store.listVisibleForStaff(userId, pg.skip, pg.limit);
    return {
      items: items.map((n) => toNotificationDto(n, now)),
      total,
    };
  }

  async markRead(userId: string, notificationId: string): Promise<{ id: string; read: true }> {
    const exists = await this.store.findVisibleNotificationForStaff(userId, notificationId);
    if (!exists) {
      throw new AppError(404, 'NOT_FOUND', 'Notification not found');
    }
    await this.store.markOneRead(notificationId, userId);
    return { id: notificationId, read: true };
  }

  async markAllRead(userId: string): Promise<{ marked: number }> {
    const marked = await this.store.markAllRead(userId);
    return { marked };
  }

  async listCustomerNotifications(
    userId: string,
    query: CustomerNotificationListQuery,
    now: Date = new Date()
  ): Promise<{ items: CustomerNotificationDto[]; total: number }> {
    const pg = buildPagination(query.page, query.limit);
    const category = query.category ?? 'all';
    const { items, total } = await this.store.listVisibleForCustomer(
      userId,
      category,
      pg.skip,
      pg.limit
    );
    return {
      items: items.map((n) => toCustomerNotificationDto(n, now)),
      total,
    };
  }

  async markCustomerRead(
    userId: string,
    notificationId: string
  ): Promise<{ id: string; read: true }> {
    const exists = await this.store.findVisibleNotificationForCustomer(userId, notificationId);
    if (!exists) {
      throw new AppError(404, 'NOT_FOUND', 'Notification not found');
    }
    await this.store.markOneRead(notificationId, userId);
    return { id: notificationId, read: true };
  }

  async markAllCustomerRead(userId: string): Promise<{ marked: number }> {
    const marked = await this.store.markAllReadForCustomer(userId);
    return { marked };
  }

  async deleteCustomerNotification(userId: string, notificationId: string): Promise<void> {
    const deleted = await this.store.deleteOneForCustomer(userId, notificationId);
    if (deleted === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Notification not found');
    }
  }

  async deleteAllCustomerNotifications(
    userId: string,
    category: CustomerNotificationCategory = 'all'
  ): Promise<{ deleted: number }> {
    const deleted = await this.store.deleteAllForCustomer(userId, category);
    return { deleted };
  }

  async notifyNewOrder(orderId: string): Promise<void> {
    const ctx = await this.store.findOrderContext(orderId);
    if (!ctx) return;

    const amountRs = paiseToRupees(ctx.totalPaise).toFixed(0);
    await this.store.createNotificationIfNew({
      audience: 'staff',
      category: 'orders',
      type: 'NEW_ORDER',
      title: `New order ${ctx.number}`,
      body: `${ctx.customerName} placed order ${ctx.number} for Rs. ${amountRs} (${ctx.schoolShort}).`,
      icon: 'shopping-bag',
      iconType: 'info',
      tags: ['New order', ctx.schoolShort],
      meta: { orderId: ctx.id, orderNumber: ctx.number },
      dedupeKey: `new_order:${ctx.id}`,
    });

    await this.store.createNotificationIfNew({
      audience: 'user',
      userId: ctx.userId,
      category: 'orders',
      type: 'order_placed',
      title: 'Order Placed',
      body: `We received order #${ctx.number} for Rs. ${amountRs} and will confirm it soon.`,
      icon: 'package',
      iconType: 'info',
      tags: ['Placed', ctx.number],
      meta: {
        orderId: ctx.id,
        orderNumber: ctx.number,
        statusLabel: 'Placed',
        href: `/orders/${ctx.id}`,
      },
      dedupeKey: `user_order_placed:${ctx.id}`,
    });

    await this.enqueueCustomerMessage(ctx, 'order_placed', `order_placed:${ctx.id}`);

    // Enqueue FCM push for staff/admin via outbox (tokens resolved live at send time)
    if (this.pushDeps) {
      await this.store.enqueueMessageIfNew({
        channel: 'push',
        recipient: 'staff:all',
        template: 'new_order_push',
        payload: {
          orderId: ctx.id,
          orderNumber: ctx.number,
          title: `New order ${ctx.number}`,
          body: `${ctx.customerName} placed order ${ctx.number} for Rs. ${amountRs} (${ctx.schoolShort}).`,
          type: 'NEW_ORDER',
          action: 'OPEN_PDF',
        },
        dedupeKey: `new_order_push:${ctx.id}`,
        maxAttempts: 5,
      });
    }
  }

  async notifyOrderStatusChanged(
    orderId: string,
    status: string,
    variantIds: string[] = [],
    extra?: OrderStatusNotificationExtra
  ): Promise<void> {
    const ctx = await this.store.findOrderContext(orderId);
    if (ctx) {
      const inApp = buildCustomerOrderNotification(ctx.number, status, extra);
      if (inApp) {
        await this.store.createNotificationIfNew({
          audience: 'user',
          userId: ctx.userId,
          category: 'orders',
          type: inApp.type,
          title: inApp.title,
          body: inApp.body,
          icon: inApp.icon,
          iconType: inApp.iconType,
          tags: [inApp.statusLabel, ctx.number],
          meta: {
            orderId: ctx.id,
            orderNumber: ctx.number,
            statusLabel: inApp.statusLabel,
            href: `/orders/${ctx.id}`,
          },
          dedupeKey: `user_order_status:${ctx.id}:${status}`,
        });
      }

      if (
        ['accepted', 'rejected', 'shipped', 'out-for-delivery', 'delivered', 'cancelled'].includes(status)
      ) {
        await this.enqueueCustomerMessage(
          ctx,
          `order_${status.replace(/-/g, '_')}`,
          `order_status:${ctx.id}:${status}`,
          extra
        );
      }
    }

    if (status === 'shipped' && variantIds.length > 0) {
      const uniqueIds = [...new Set(variantIds)];
      for (const vid of uniqueIds) {
        await this.notifyLowStockIfNeeded(vid);
      }
    }
  }

  async notifyLowStockIfNeeded(variantId: string, now: Date = new Date()): Promise<void> {
    const v = await this.store.findLowStockVariantContext(variantId);
    if (!v) return;

    const available = Math.max(0, v.stock - v.reserved);
    if (available > v.lowStockThreshold) return;

    await this.store.createNotificationIfNew({
      audience: 'staff',
      category: 'inventory',
      type: 'LOW_STOCK',
      title: 'Low stock alert',
      body: `${v.productName} (size ${v.size}) has ${available} unit(s) left.`,
      icon: 'alert-circle',
      iconType: 'warning',
      tags: ['Low stock', v.schoolShort],
      meta: { variantId: v.variantId, available, threshold: v.lowStockThreshold },
      dedupeKey: `low_stock:${v.variantId}:${hourBucket(now)}`,
    });
  }

  async notifyExchangeRequest(exchangeId: string): Promise<void> {
    const ctx = await this.store.findExchangeContext(exchangeId);
    if (!ctx) return;

    await this.store.createNotificationIfNew({
      audience: 'staff',
      category: 'exchanges',
      type: 'EXCHANGE_REQUEST',
      title: `Exchange requested (${ctx.orderNumber})`,
      body: `${ctx.customerName} requested size ${ctx.fromSize} to ${ctx.toSize} for ${ctx.itemName} (qty ${ctx.qty}).`,
      icon: 'repeat',
      iconType: 'warning',
      tags: ['Exchange', ctx.orderNumber],
      meta: { exchangeId: ctx.id, orderNumber: ctx.orderNumber },
      dedupeKey: `exchange_req:${ctx.id}`,
    });
  }

  private async enqueueCustomerMessage(
    ctx: {
      id: string;
      userId?: string;
      number: string;
      totalPaise: number;
      status: string;
      customerPhone: string | null;
      customerEmail: string | null;
    },
    template: string,
    dedupeKey: string,
    extra?: OrderStatusNotificationExtra
  ): Promise<void> {
    if (this.pushDeps && ctx.userId) {
      const pushCopy: Record<string, { title: string; body: string }> = {
        order_accepted: {
          title: `Order Accepted — ${ctx.number}`,
          body: extra?.adminContactPhone
            ? `Your order ${ctx.number} is accepted. Contact: ${extra.adminContactPhone}.`
            : `Your order ${ctx.number} has been accepted.`,
        },
        order_rejected: {
          title: `Order Rejected — ${ctx.number}`,
          body: extra?.reason
            ? `Order ${ctx.number} was rejected: ${extra.reason}`
            : `Order ${ctx.number} could not be accepted.`,
        },
        order_shipped: {
          title: `Order Shipped — ${ctx.number}`,
          body: `Your order ${ctx.number} has been shipped.`,
        },
        order_out_for_delivery: {
          title: `Out for Delivery — ${ctx.number}`,
          body: `Your order ${ctx.number} is out for delivery.`,
        },
        order_delivered: {
          title: `Order Delivered — ${ctx.number}`,
          body: `Your order ${ctx.number} has been delivered.`,
        },
        order_cancelled: {
          title: `Order Cancelled — ${ctx.number}`,
          body: `Your order ${ctx.number} has been cancelled.`,
        },
      };
      const copy = pushCopy[template];
      if (copy) {
        await this.store.enqueueMessageIfNew({
          channel: 'push',
          recipient: `user:${ctx.userId}`,
          template,
          payload: {
            orderId: ctx.id,
            orderNumber: ctx.number,
            title: copy.title,
            body: copy.body,
            type: 'ORDER_STATUS',
            status: ctx.status,
          },
          dedupeKey: `${dedupeKey}:push`,
          maxAttempts: 5,
        });
      }
    }

    const channel = ctx.customerPhone ? 'sms' : ctx.customerEmail ? 'email' : null;
    const recipient = ctx.customerPhone ?? ctx.customerEmail;
    if (!channel || !recipient) {
      this.logger.warn({ orderId: ctx.id }, 'Customer has no phone/email; skipping outbound message');
      return;
    }

    await this.store.enqueueMessageIfNew({
      channel,
      recipient,
      template,
      payload: {
        orderId: ctx.id,
        orderNumber: ctx.number,
        status: ctx.status,
        total: paiseToRupees(ctx.totalPaise),
        ...(extra?.deliveryDateTime ? { deliveryDateTime: extra.deliveryDateTime } : {}),
        ...(extra?.adminContactPhone ? { adminContactPhone: extra.adminContactPhone } : {}),
        ...(extra?.reason ? { reason: extra.reason } : {}),
      },
      dedupeKey,
      maxAttempts: 5,
    });
  }

  async processOutboxBatch(batchSize = 20, now: Date = new Date()): Promise<{ sent: number; failed: number; deadLettered: number }> {
    if (this.workerInProgress) {
      return { sent: 0, failed: 0, deadLettered: 0 };
    }
    this.workerInProgress = true;
    let sent = 0;
    let failed = 0;
    let deadLettered = 0;

    try {
      const messages = await this.store.claimPendingMessages(batchSize);
      for (const msg of messages) {
        try {
          const payloadObj = (
            msg.payload && typeof msg.payload === 'object' ? msg.payload : {}
          ) as Record<string, unknown>;

          if (msg.channel === 'push') {
            if (!this.pushDeps) {
              await this.store.markMessageSent(msg.id);
              sent++;
              continue;
            }
            const tokens =
              msg.recipient === 'staff:all'
                ? await this.pushDeps.deviceStore.listActiveTokensForStaff()
                : msg.recipient.startsWith('user:')
                ? await this.pushDeps.deviceStore.listActiveTokensForUser(msg.recipient.slice(5))
                : [];

            if (tokens.length > 0) {
              const data: Record<string, string> = {};
              for (const [k, v] of Object.entries(payloadObj)) {
                if (k !== 'title' && k !== 'body' && v !== undefined && v !== null) {
                  data[k] = String(v);
                }
              }
              const res = await this.pushDeps.pushSender.sendMulticast(tokens, {
                title: String(payloadObj.title ?? 'Vardhman School Uniforms'),
                body: String(payloadObj.body ?? 'You have a new update.'),
                data,
              });
              if (res.invalidTokens.length > 0) {
                await this.pushDeps.deviceStore.deactivateByTokens(res.invalidTokens);
              }
            }
          } else {
            await this.sender.send({
              channel: msg.channel,
              recipient: msg.recipient,
              template: msg.template,
              payload: payloadObj,
            });
          }
          await this.store.markMessageSent(msg.id);
          sent++;
        } catch (err) {
          const errorText = err instanceof Error ? err.message : 'Outbound send failed';
          const exhausted = msg.attempts >= msg.maxAttempts;
          const status = exhausted ? 'dead_letter' : 'failed';
          const nextAttemptAt = new Date(now.getTime() + computeRetryDelayMs(msg.attempts));

          await this.store.markMessageFailed({
            id: msg.id,
            status,
            nextAttemptAt,
            lastError: errorText,
          });

          if (exhausted) {
            deadLettered++;
            Sentry.captureException(err, {
              extra: { messageId: msg.id, channel: msg.channel, template: msg.template },
            });
            this.logger.error(
              {
                messageId: msg.id,
                channel: msg.channel,
                recipient: maskRecipient(msg.channel, msg.recipient),
                attempts: msg.attempts,
              },
              'Outbound notification exhausted retries (dead_letter)'
            );
          } else {
            failed++;
            this.logger.warn(
              {
                messageId: msg.id,
                channel: msg.channel,
                recipient: maskRecipient(msg.channel, msg.recipient),
                attempts: msg.attempts,
                nextAttemptAt: nextAttemptAt.toISOString(),
              },
              'Outbound notification failed; scheduled retry'
            );
          }
        }
      }
      return { sent, failed, deadLettered };
    } finally {
      this.workerInProgress = false;
    }
  }
}
