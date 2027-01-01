import type {
  MessageChannel,
  MessageStatus,
  Notification,
  NotificationAudience,
  NotificationCategory,
  OutboundMessage,
  Prisma,
  PrismaClient,
} from '@prisma/client';

export type NotificationWithRead = Notification & {
  reads: Array<{ userId: string }>;
};

export interface CreateNotificationInput {
  audience: NotificationAudience;
  userId?: string | null;
  category: NotificationCategory;
  type: string;
  title: string;
  body: string;
  icon: string;
  iconType: 'info' | 'warning' | 'success' | 'error';
  tags: string[];
  meta?: Prisma.InputJsonValue;
  dedupeKey?: string;
}

export interface EnqueueMessageInput {
  channel: MessageChannel;
  recipient: string;
  template: string;
  payload: Prisma.InputJsonValue;
  dedupeKey?: string;
  maxAttempts?: number;
}

export interface OrderNotificationContext {
  id: string;
  userId: string;
  number: string;
  totalPaise: number;
  status: string;
  schoolShort: string;
  customerPhone: string | null;
  customerEmail: string | null;
  customerName: string;
}

export interface LowStockVariantContext {
  variantId: string;
  productName: string;
  schoolShort: string;
  size: string;
  stock: number;
  reserved: number;
  lowStockThreshold: number;
}

export interface ExchangeNotificationContext {
  id: string;
  orderNumber: string;
  customerName: string;
  itemName: string;
  fromSize: string;
  toSize: string;
  qty: number;
}

export interface NotificationStore {
  createNotificationIfNew(input: CreateNotificationInput): Promise<Notification | null>;
  enqueueMessageIfNew(input: EnqueueMessageInput): Promise<OutboundMessage | null>;
  listVisibleForStaff(userId: string, skip: number, take: number): Promise<{ items: NotificationWithRead[]; total: number }>;
  findVisibleNotificationForStaff(userId: string, notificationId: string): Promise<Notification | null>;
  markOneRead(notificationId: string, userId: string): Promise<void>;
  markAllRead(userId: string): Promise<number>;
  listVisibleForCustomer(
    userId: string,
    category: 'all' | 'orders' | 'news',
    skip: number,
    take: number
  ): Promise<{ items: NotificationWithRead[]; total: number }>;
  findVisibleNotificationForCustomer(
    userId: string,
    notificationId: string
  ): Promise<Notification | null>;
  markAllReadForCustomer(userId: string): Promise<number>;
  deleteOneForCustomer(userId: string, notificationId: string): Promise<number>;
  deleteAllForCustomer(
    userId: string,
    category: 'all' | 'orders' | 'news'
  ): Promise<number>;
  claimPendingMessages(limit: number): Promise<OutboundMessage[]>;
  markMessageSent(id: string): Promise<void>;
  markMessageFailed(input: {
    id: string;
    status: Extract<MessageStatus, 'failed' | 'dead_letter'>;
    nextAttemptAt: Date;
    lastError: string;
  }): Promise<void>;
  findOrderContext(orderId: string): Promise<OrderNotificationContext | null>;
  findLowStockVariantContext(variantId: string): Promise<LowStockVariantContext | null>;
  findExchangeContext(exchangeId: string): Promise<ExchangeNotificationContext | null>;
}

export class NotificationRepository implements NotificationStore {
  constructor(private readonly prisma: PrismaClient) {}

  async createNotificationIfNew(input: CreateNotificationInput): Promise<Notification | null> {
    try {
      return await this.prisma.notification.create({
        data: {
          audience: input.audience,
          userId: input.userId ?? null,
          category: input.category,
          type: input.type,
          title: input.title,
          body: input.body,
          icon: input.icon,
          iconType: input.iconType,
          tags: input.tags,
          meta: input.meta ?? {},
          dedupeKey: input.dedupeKey ?? null,
        },
      });
    } catch (err) {
      const prismaErr = err as { code?: string };
      if (prismaErr?.code === 'P2002') {
        return null;
      }
      throw err;
    }
  }

  async enqueueMessageIfNew(input: EnqueueMessageInput): Promise<OutboundMessage | null> {
    try {
      return await this.prisma.outboundMessage.create({
        data: {
          channel: input.channel,
          recipient: input.recipient,
          template: input.template,
          payload: input.payload,
          dedupeKey: input.dedupeKey ?? null,
          status: 'pending',
          maxAttempts: input.maxAttempts ?? 5,
        },
      });
    } catch (err) {
      const prismaErr = err as { code?: string };
      if (prismaErr?.code === 'P2002') {
        return null;
      }
      throw err;
    }
  }

  async listVisibleForStaff(
    userId: string,
    skip: number,
    take: number
  ): Promise<{ items: NotificationWithRead[]; total: number }> {
    const where: Prisma.NotificationWhereInput = {
      OR: [{ audience: 'staff' }, { userId }],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        include: {
          reads: {
            where: { userId },
            select: { userId: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return { items, total };
  }

  findVisibleNotificationForStaff(userId: string, notificationId: string): Promise<Notification | null> {
    return this.prisma.notification.findFirst({
      where: {
        id: notificationId,
        OR: [{ audience: 'staff' }, { userId }],
      },
    });
  }

  async markOneRead(notificationId: string, userId: string): Promise<void> {
    await this.prisma.notificationRead.upsert({
      where: { notificationId_userId: { notificationId, userId } },
      update: {},
      create: { notificationId, userId },
    });
  }

  async markAllRead(userId: string): Promise<number> {
    const unread = await this.prisma.notification.findMany({
      where: {
        OR: [{ audience: 'staff' }, { userId }],
        reads: { none: { userId } },
      },
      select: { id: true },
    });
    if (unread.length === 0) return 0;

    const result = await this.prisma.notificationRead.createMany({
      data: unread.map((n) => ({ notificationId: n.id, userId })),
      skipDuplicates: true,
    });
    return result.count;
  }

  private buildCustomerWhere(
    userId: string,
    category: 'all' | 'orders' | 'news'
  ): Prisma.NotificationWhereInput {
    return {
      audience: 'user',
      userId,
      ...(category === 'orders'
        ? { category: 'orders' as const }
        : category === 'news'
        ? { category: 'system' as const }
        : {}),
    };
  }

  async listVisibleForCustomer(
    userId: string,
    category: 'all' | 'orders' | 'news',
    skip: number,
    take: number
  ): Promise<{ items: NotificationWithRead[]; total: number }> {
    const where = this.buildCustomerWhere(userId, category);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        include: {
          reads: {
            where: { userId },
            select: { userId: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return { items, total };
  }

  findVisibleNotificationForCustomer(
    userId: string,
    notificationId: string
  ): Promise<Notification | null> {
    return this.prisma.notification.findFirst({
      where: {
        id: notificationId,
        audience: 'user',
        userId,
      },
    });
  }

  async markAllReadForCustomer(userId: string): Promise<number> {
    const unread = await this.prisma.notification.findMany({
      where: {
        audience: 'user',
        userId,
        reads: { none: { userId } },
      },
      select: { id: true },
    });
    if (unread.length === 0) return 0;

    const result = await this.prisma.notificationRead.createMany({
      data: unread.map((n) => ({ notificationId: n.id, userId })),
      skipDuplicates: true,
    });
    return result.count;
  }

  async deleteOneForCustomer(userId: string, notificationId: string): Promise<number> {
    const result = await this.prisma.notification.deleteMany({
      where: {
        id: notificationId,
        audience: 'user',
        userId,
      },
    });
    return result.count;
  }

  async deleteAllForCustomer(
    userId: string,
    category: 'all' | 'orders' | 'news'
  ): Promise<number> {
    const result = await this.prisma.notification.deleteMany({
      where: this.buildCustomerWhere(userId, category),
    });
    return result.count;
  }

  async claimPendingMessages(limit: number): Promise<OutboundMessage[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        channel: MessageChannel;
        recipient: string;
        template: string;
        payload: Prisma.JsonValue;
        dedupe_key: string | null;
        status: MessageStatus;
        attempts: number;
        max_attempts: number;
        next_attempt_at: Date;
        last_error: string | null;
        sent_at: Date | null;
        created_at: Date;
        updated_at: Date;
      }>
    >`
      WITH claimed AS (
        SELECT "id"
        FROM "outbound_messages"
        WHERE "status" IN ('pending'::"MessageStatus", 'failed'::"MessageStatus")
          AND "next_attempt_at" <= NOW()
          AND "attempts" < "max_attempts"
        ORDER BY "next_attempt_at" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "outbound_messages" om
      SET "status" = 'processing'::"MessageStatus",
          "attempts" = om."attempts" + 1,
          "updated_at" = NOW()
      FROM claimed
      WHERE om."id" = claimed."id"
      RETURNING om.*
    `;

    return rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      recipient: r.recipient,
      template: r.template,
      payload: r.payload,
      dedupeKey: r.dedupe_key,
      status: r.status,
      attempts: r.attempts,
      maxAttempts: r.max_attempts,
      nextAttemptAt: r.next_attempt_at,
      lastError: r.last_error,
      sentAt: r.sent_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async markMessageSent(id: string): Promise<void> {
    await this.prisma.outboundMessage.update({
      where: { id },
      data: {
        status: 'sent',
        sentAt: new Date(),
        lastError: null,
      },
    });
  }

  async markMessageFailed(input: {
    id: string;
    status: Extract<MessageStatus, 'failed' | 'dead_letter'>;
    nextAttemptAt: Date;
    lastError: string;
  }): Promise<void> {
    await this.prisma.outboundMessage.update({
      where: { id: input.id },
      data: {
        status: input.status,
        nextAttemptAt: input.nextAttemptAt,
        lastError: input.lastError.slice(0, 500),
      },
    });
  }

  async findOrderContext(orderId: string): Promise<OrderNotificationContext | null> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        user: { select: { name: true, phone: true, email: true } },
        items: { select: { schoolSnapshot: true }, take: 1 },
      },
    });
    if (!order) return null;
    return {
      id: order.id,
      userId: order.userId,
      number: order.number,
      totalPaise: order.total,
      status: order.status === 'out_for_delivery' ? 'out-for-delivery' : order.status,
      schoolShort: order.items[0]?.schoolSnapshot ?? 'Universal',
      customerPhone: order.user.phone,
      customerEmail: order.user.email,
      customerName: order.user.name,
    };
  }

  async findLowStockVariantContext(variantId: string): Promise<LowStockVariantContext | null> {
    const v = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: {
        product: {
          select: {
            name: true,
            school: { select: { shortName: true } },
          },
        },
      },
    });
    if (!v) return null;
    return {
      variantId: v.id,
      productName: v.product.name,
      schoolShort: v.product.school?.shortName ?? 'Universal',
      size: v.size,
      stock: v.stock,
      reserved: v.reserved,
      lowStockThreshold: v.lowStockThreshold,
    };
  }

  async findExchangeContext(exchangeId: string): Promise<ExchangeNotificationContext | null> {
    const ex = await this.prisma.exchangeRequest.findUnique({
      where: { id: exchangeId },
      include: {
        order: { select: { number: true } },
        user: { select: { name: true } },
        orderItem: { select: { nameSnapshot: true, size: true } },
        requestedVariant: { select: { size: true } },
      },
    });
    if (!ex) return null;
    return {
      id: ex.id,
      orderNumber: ex.order.number,
      customerName: ex.user.name,
      itemName: ex.orderItem.nameSnapshot,
      fromSize: ex.orderItem.size,
      toSize: ex.requestedVariant.size,
      qty: ex.qty,
    };
  }
}
