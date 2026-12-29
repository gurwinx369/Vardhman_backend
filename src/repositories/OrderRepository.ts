import type {
  Address,
  Order,
  OrderEvent,
  OrderItem,
  OrderStatus,
  Payment,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  PrismaClient,
  Product,
  ProductImage,
  ProductVariant,
  School,
  Setting,
} from '@prisma/client';
import {
  deductReservedOnShip,
  releaseReservedStock,
  reserveStock,
  type StockReserveItem,
} from './InventoryRepository';
import { AppError } from '../utils/AppError';

export type OrderWithDetails = Order & {
  items: OrderItem[];
  events: OrderEvent[];
  payment?: Payment | null;
};

export type RecentOrderRecord = Order & {
  items: Array<
    OrderItem & {
      variant: {
        product: {
          school: Pick<School, 'name' | 'shortName'> | null;
        };
      };
    }
  >;
};

export type PricedVariantRecord = ProductVariant & {
  product: Product & {
    school: Pick<School, 'id' | 'name' | 'shortName' | 'showInCustomerApp' | 'deletedAt'> | null;
    images: ProductImage[];
  };
};

export interface CreateOrderTransactionInput {
  userId: string;
  idempotencyKey: string;
  paymentMethod: PaymentMethod;
  addressSnapshot: Prisma.InputJsonValue;
  items: StockReserveItem[];
  orderItems: Array<{
    variantId: string;
    nameSnapshot: string;
    imageSnapshot: string | null;
    size: string;
    schoolSnapshot: string;
    price: number;
    qty: number;
  }>;
  subtotalPaise: number;
  discountPaise: number;
  deliveryFeePaise: number;
  totalPaise: number;
  couponId?: string | null;
  couponCode?: string | null;
}

export interface UpdateOrderStatusTransactionInput {
  orderId: string;
  expectedCurrentStatus: OrderStatus;
  nextStatus: OrderStatus;
  actorId: string;
  courier?: string;
  trackingNumber?: string;
  eta?: string;
  note?: string;
  cancelReason?: string;
  markCodPaid: boolean;
  items: StockReserveItem[];
}

export interface AcceptOrderTransactionInput {
  orderId: string;
  actorId: string;
  deliveryDateTime: Date;
  adminContactPhone: string | null;
  note?: string;
}

export interface RejectOrderTransactionInput {
  orderId: string;
  actorId: string;
  reason: string;
  items: StockReserveItem[];
}

export interface OrderStore {
  getPricedVariants(variantIds: string[]): Promise<PricedVariantRecord[]>;
  getSettings(): Promise<Setting>;
  findUserAddress(userId: string, addressId: string): Promise<Address | null>;
  findActorPhone(userId: string): Promise<string | null>;
  findByIdempotencyKey(userId: string, idempotencyKey: string): Promise<OrderWithDetails | null>;
  createOrderAtomic(input: CreateOrderTransactionInput): Promise<{ order: OrderWithDetails; created: boolean }>;
  listCustomerOrders(userId: string, status: OrderStatus | undefined, skip: number, take: number): Promise<{ items: OrderWithDetails[]; total: number }>;
  findCustomerOrderById(userId: string, orderId: string): Promise<OrderWithDetails | null>;
  listRecentOrders(limit: number): Promise<RecentOrderRecord[]>;
  listAdminOrders(filter: { status?: OrderStatus; query?: string; skip: number; take: number }): Promise<{ items: OrderWithDetails[]; total: number }>;
  findAdminOrderById(orderId: string): Promise<OrderWithDetails | null>;
  transitionOrderStatus(input: UpdateOrderStatusTransactionInput): Promise<OrderWithDetails>;
  acceptOrderAtomic(input: AcceptOrderTransactionInput): Promise<OrderWithDetails>;
  rejectOrderAtomic(input: RejectOrderTransactionInput): Promise<OrderWithDetails>;
  markPaymentNeedsManualRefund(orderId: string): Promise<void>;
}

const ORDER_INCLUDE = {
  items: true,
  events: { orderBy: { createdAt: 'asc' as const } },
  payment: true,
};

export class OrderRepository implements OrderStore {
  constructor(private readonly prisma: PrismaClient) {}

  getPricedVariants(variantIds: string[]): Promise<PricedVariantRecord[]> {
    return this.prisma.productVariant.findMany({
      where: {
        id: { in: variantIds },
        product: {
          draft: false,
          deletedAt: null,
          OR: [{ schoolId: null }, { school: { showInCustomerApp: true, deletedAt: null } }],
        },
      },
      include: {
        product: {
          include: {
            school: {
              select: {
                id: true,
                name: true,
                shortName: true,
                showInCustomerApp: true,
                deletedAt: true,
              },
            },
            images: { orderBy: { sortOrder: 'asc' } },
          },
        },
      },
    });
  }

  getSettings(): Promise<Setting> {
    return this.prisma.setting.upsert({
      where: { id: 1 },
      update: {},
      create: {
        id: 1,
        deliveryFee: 0,
        freeDeliveryAbove: null,
        exchangeDays: 7,
        dailyRevenueTarget: 0,
      },
    });
  }

  findUserAddress(userId: string, addressId: string): Promise<Address | null> {
    return this.prisma.address.findFirst({ where: { id: addressId, userId } });
  }

  async findActorPhone(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });
    return user?.phone ?? null;
  }

  findByIdempotencyKey(userId: string, idempotencyKey: string): Promise<OrderWithDetails | null> {
    return this.prisma.order.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey } },
      include: ORDER_INCLUDE,
    });
  }

  async createOrderAtomic(
    input: CreateOrderTransactionInput
  ): Promise<{ order: OrderWithDetails; created: boolean }> {
    try {
      const order = await this.prisma.$transaction(async (tx) => {
        // 1. Atomically reserve stock (sorted by variantId to avoid deadlocks)
        await reserveStock(tx, input.items);

        // 2. Generate sequential human-readable VU- order number
        const seqRows = await tx.$queryRaw<Array<{ num: bigint }>>`
          SELECT nextval('"order_number_seq"') AS num
        `;
        const orderNumber = `VU-${Number(seqRows[0].num)}`;

        // 3. Create order, immutable snapshots, and initial event
        const created = await tx.order.create({
          data: {
            number: orderNumber,
            userId: input.userId,
            status: 'placed',
            subtotal: input.subtotalPaise,
            discount: input.discountPaise,
            deliveryFee: input.deliveryFeePaise,
            total: input.totalPaise,
            paymentMethod: input.paymentMethod,
            paymentStatus: 'pending',
            addressSnapshot: input.addressSnapshot,
            couponCode: input.couponCode ?? null,
            idempotencyKey: input.idempotencyKey,
            items: { create: input.orderItems },
            events: {
              create: {
                status: 'placed',
                note: 'Order placed',
                actorId: input.userId,
              },
            },
            payment: {
              create: {
                provider: input.paymentMethod === 'cod' ? 'cod' : 'razorpay',
                amount: input.totalPaise,
                currency: 'INR',
                status: 'pending',
                method: input.paymentMethod,
              },
            },
          },
          include: ORDER_INCLUDE,
        });

        // 4. Record coupon redemption inside the same transaction
        if (input.couponId && input.discountPaise > 0) {
          await tx.couponRedemption.create({
            data: {
              couponId: input.couponId,
              userId: input.userId,
              orderId: created.id,
              discount: input.discountPaise,
            },
          });
        }

        // 5. Remove purchased items from user's cart (if present)
        const cart = await tx.cart.findUnique({ where: { userId: input.userId }, select: { id: true } });
        if (cart) {
          await tx.cartItem.deleteMany({
            where: {
              cartId: cart.id,
              variantId: { in: input.items.map((i) => i.variantId) },
            },
          });
        }

        return created;
      }, { maxWait: 10_000, timeout: 20_000 });

      return { order, created: true };
    } catch (err) {
      // Handle simultaneous duplicate Idempotency-Key race cleanly
      const prismaErr = err as { code?: string };
      if (prismaErr?.code === 'P2002') {
        const existing = await this.findByIdempotencyKey(input.userId, input.idempotencyKey);
        if (existing) return { order: existing, created: false };
      }
      throw err;
    }
  }

  async listCustomerOrders(
    userId: string,
    status: OrderStatus | undefined,
    skip: number,
    take: number
  ): Promise<{ items: OrderWithDetails[]; total: number }> {
    const where: Prisma.OrderWhereInput = {
      userId,
      ...(status ? { status } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        include: ORDER_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.order.count({ where }),
    ]);
    return { items, total };
  }

  findCustomerOrderById(userId: string, orderId: string): Promise<OrderWithDetails | null> {
    return this.prisma.order.findFirst({
      where: { id: orderId, userId },
      include: ORDER_INCLUDE,
    });
  }

  listRecentOrders(limit: number): Promise<RecentOrderRecord[]> {
    return this.prisma.order.findMany({
      include: {
        items: {
          include: {
            variant: {
              select: {
                product: {
                  select: {
                    school: {
                      select: { name: true, shortName: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async listAdminOrders(filter: {
    status?: OrderStatus;
    query?: string;
    skip: number;
    take: number;
  }): Promise<{ items: OrderWithDetails[]; total: number }> {
    const where: Prisma.OrderWhereInput = {};
    if (filter.status) where.status = filter.status;
    if (filter.query && filter.query.trim()) {
      const q = filter.query.trim();
      where.OR = [
        { number: { contains: q, mode: 'insensitive' } },
        { user: { name: { contains: q, mode: 'insensitive' } } },
        { user: { phone: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        include: ORDER_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: filter.skip,
        take: filter.take,
      }),
      this.prisma.order.count({ where }),
    ]);
    return { items, total };
  }

  findAdminOrderById(orderId: string): Promise<OrderWithDetails | null> {
    return this.prisma.order.findUnique({
      where: { id: orderId },
      include: ORDER_INCLUDE,
    });
  }

  transitionOrderStatus(input: UpdateOrderStatusTransactionInput): Promise<OrderWithDetails> {
    return this.prisma.$transaction(async (tx) => {
      // Optimistic status lock prevents concurrent double-transitions
      const claimed = await tx.order.updateMany({
        where: { id: input.orderId, status: input.expectedCurrentStatus },
        data: {
          status: input.nextStatus,
          ...(input.courier !== undefined ? { courier: input.courier } : {}),
          ...(input.trackingNumber !== undefined ? { trackingNumber: input.trackingNumber } : {}),
          ...(input.eta !== undefined ? { eta: input.eta } : {}),
          ...(input.cancelReason !== undefined ? { cancelReason: input.cancelReason } : {}),
          ...(input.markCodPaid ? { paymentStatus: 'paid' satisfies PaymentStatus } : {}),
        },
      });
      if (claimed.count === 0) {
        throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Order status changed concurrently; please retry');
      }

      if (input.nextStatus === 'shipped') {
        await deductReservedOnShip(tx, input.items, input.orderId, input.actorId);
      } else if (input.nextStatus === 'cancelled') {
        await releaseReservedStock(tx, input.items);
      }

      if (input.markCodPaid) {
        await tx.payment.updateMany({
          where: { orderId: input.orderId, provider: 'cod', status: 'pending' },
          data: { status: 'paid', capturedAt: new Date() },
        });
      }

      await tx.orderEvent.create({
        data: {
          orderId: input.orderId,
          status: input.nextStatus,
          note: input.note ?? input.cancelReason ?? null,
          actorId: input.actorId,
        },
      });

      return tx.order.findUniqueOrThrow({
        where: { id: input.orderId },
        include: ORDER_INCLUDE,
      });
    }, { maxWait: 10_000, timeout: 20_000 });
  }

  acceptOrderAtomic(input: AcceptOrderTransactionInput): Promise<OrderWithDetails> {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const claimed = await tx.order.updateMany({
        where: { id: input.orderId, status: 'placed' },
        data: {
          status: 'accepted',
          deliveryDateTime: input.deliveryDateTime,
          adminContactPhone: input.adminContactPhone,
          acceptedAt: now,
          acceptedById: input.actorId,
        },
      });
      if (claimed.count === 0) {
        throw new AppError(
          409,
          'INVALID_STATUS_TRANSITION',
          'Order is no longer awaiting acceptance; please refresh'
        );
      }

      await tx.orderEvent.create({
        data: {
          orderId: input.orderId,
          status: 'accepted',
          note: input.note || 'Order accepted',
          actorId: input.actorId,
        },
      });

      return tx.order.findUniqueOrThrow({
        where: { id: input.orderId },
        include: ORDER_INCLUDE,
      });
    }, { maxWait: 10_000, timeout: 20_000 });
  }

  rejectOrderAtomic(input: RejectOrderTransactionInput): Promise<OrderWithDetails> {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const claimed = await tx.order.updateMany({
        where: { id: input.orderId, status: 'placed' },
        data: {
          status: 'rejected',
          cancelReason: input.reason,
          rejectedAt: now,
          rejectedById: input.actorId,
        },
      });
      if (claimed.count === 0) {
        throw new AppError(
          409,
          'INVALID_STATUS_TRANSITION',
          'Order is no longer awaiting acceptance; please refresh'
        );
      }

      await releaseReservedStock(tx, input.items);

      await tx.orderEvent.create({
        data: {
          orderId: input.orderId,
          status: 'rejected',
          note: input.reason,
          actorId: input.actorId,
        },
      });

      return tx.order.findUniqueOrThrow({
        where: { id: input.orderId },
        include: ORDER_INCLUDE,
      });
    }, { maxWait: 10_000, timeout: 20_000 });
  }

  async markPaymentNeedsManualRefund(orderId: string): Promise<void> {
    await this.prisma.payment.updateMany({
      where: { orderId },
      data: { needsManualRefund: true },
    });
  }
}
