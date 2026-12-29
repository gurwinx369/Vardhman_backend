import type { Banner, Bundle, Coupon, CouponType, PrismaClient, School, Setting } from '@prisma/client';
import type { ProductWithRelations } from '../services/productFormatters';
import { PRODUCT_INCLUDE } from './CatalogRepository';

export type BundleWithRelations = Bundle & {
  school: Pick<School, 'id' | 'slug' | 'name' | 'shortName' | 'showInCustomerApp' | 'deletedAt'> | null;
  items: Array<{
    id: string;
    qty: number;
    product: ProductWithRelations;
  }>;
};

export interface CouponWriteData {
  code: string;
  type: CouponType;
  value: number;
  minOrder: number;
  maxDiscount: number | null;
  usageLimit: number | null;
  perUserLimit: number | null;
  validFrom: Date;
  validUntil: Date;
  active: boolean;
}

export interface BundleWriteData {
  schoolId: string | null;
  name: string;
  price: number;
  mrp: number;
  active: boolean;
  items: Array<{ productId: string; qty: number }>;
}

export interface BannerWriteData {
  imageUrl: string;
  title: string;
  alt: string;
  sortOrder: number;
  active: boolean;
}

export interface SettingsUpdateData {
  deliveryFee?: number;
  freeDeliveryAbove?: number | null;
  exchangeDays?: number;
  dailyRevenueTarget?: number;
  shopContactPhone?: string | null;
}

export interface ContentStore {
  listCoupons(skip: number, take: number): Promise<{ items: Coupon[]; total: number }>;
  findCouponById(id: string): Promise<Coupon | null>;
  findCouponByCode(code: string): Promise<Coupon | null>;
  countCouponRedemptions(couponId: string, userId?: string): Promise<number>;
  createCoupon(data: CouponWriteData): Promise<Coupon>;
  updateCoupon(id: string, data: Partial<CouponWriteData>): Promise<Coupon>;

  listBundles(publicOnly: boolean, skip?: number, take?: number): Promise<{ items: BundleWithRelations[]; total: number }>;
  findBundleById(id: string): Promise<BundleWithRelations | null>;
  countActiveProducts(productIds: string[]): Promise<number>;
  findActiveSchool(id: string): Promise<School | null>;
  createBundle(data: BundleWriteData): Promise<BundleWithRelations>;
  updateBundle(id: string, data: Partial<BundleWriteData>): Promise<BundleWithRelations>;

  listBanners(publicOnly: boolean): Promise<Banner[]>;
  findBannerById(id: string): Promise<Banner | null>;
  createBanner(data: BannerWriteData): Promise<Banner>;
  updateBanner(id: string, data: Partial<BannerWriteData>): Promise<Banner>;

  getSettings(): Promise<Setting>;
  updateSettings(data: SettingsUpdateData): Promise<Setting>;
}

const BUNDLE_INCLUDE = {
  school: {
    select: {
      id: true,
      slug: true,
      name: true,
      shortName: true,
      showInCustomerApp: true,
      deletedAt: true,
    },
  },
  items: {
    include: {
      product: { include: PRODUCT_INCLUDE },
    },
  },
};

export class ContentRepository implements ContentStore {
  constructor(private readonly prisma: PrismaClient) {}

  async listCoupons(skip: number, take: number): Promise<{ items: Coupon[]; total: number }> {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.coupon.findMany({
        orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
        skip,
        take,
      }),
      this.prisma.coupon.count(),
    ]);
    return { items, total };
  }

  findCouponById(id: string): Promise<Coupon | null> {
    return this.prisma.coupon.findUnique({ where: { id } });
  }

  findCouponByCode(code: string): Promise<Coupon | null> {
    return this.prisma.coupon.findUnique({ where: { code } });
  }

  countCouponRedemptions(couponId: string, userId?: string): Promise<number> {
    return this.prisma.couponRedemption.count({
      where: {
        couponId,
        ...(userId ? { userId } : {}),
      },
    });
  }

  createCoupon(data: CouponWriteData): Promise<Coupon> {
    return this.prisma.coupon.create({ data });
  }

  updateCoupon(id: string, data: Partial<CouponWriteData>): Promise<Coupon> {
    return this.prisma.coupon.update({ where: { id }, data });
  }

  async listBundles(
    publicOnly: boolean,
    skip = 0,
    take = 50
  ): Promise<{ items: BundleWithRelations[]; total: number }> {
    const where = publicOnly
      ? {
          active: true,
          OR: [{ schoolId: null }, { school: { showInCustomerApp: true, deletedAt: null } }],
        }
      : {};

    const [items, total] = await this.prisma.$transaction([
      this.prisma.bundle.findMany({
        where,
        include: BUNDLE_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.bundle.count({ where }),
    ]);
    return { items, total };
  }

  findBundleById(id: string): Promise<BundleWithRelations | null> {
    return this.prisma.bundle.findUnique({ where: { id }, include: BUNDLE_INCLUDE });
  }

  countActiveProducts(productIds: string[]): Promise<number> {
    if (productIds.length === 0) return Promise.resolve(0);
    return this.prisma.product.count({
      where: { id: { in: productIds }, deletedAt: null },
    });
  }

  findActiveSchool(id: string): Promise<School | null> {
    return this.prisma.school.findFirst({ where: { id, deletedAt: null } });
  }

  createBundle(data: BundleWriteData): Promise<BundleWithRelations> {
    return this.prisma.bundle.create({
      data: {
        schoolId: data.schoolId,
        name: data.name,
        price: data.price,
        mrp: data.mrp,
        active: data.active,
        items: { create: data.items },
      },
      include: BUNDLE_INCLUDE,
    });
  }

  updateBundle(id: string, data: Partial<BundleWriteData>): Promise<BundleWithRelations> {
    return this.prisma.$transaction(async (tx) => {
      const { items, ...scalar } = data;
      if (Object.keys(scalar).length > 0) {
        await tx.bundle.update({ where: { id }, data: scalar });
      }
      if (items !== undefined) {
        await tx.bundleItem.deleteMany({ where: { bundleId: id } });
        if (items.length > 0) {
          await tx.bundleItem.createMany({
            data: items.map((it) => ({ bundleId: id, productId: it.productId, qty: it.qty })),
          });
        }
      }
      return tx.bundle.findUniqueOrThrow({ where: { id }, include: BUNDLE_INCLUDE });
    });
  }

  listBanners(publicOnly: boolean): Promise<Banner[]> {
    return this.prisma.banner.findMany({
      where: publicOnly ? { active: true } : {},
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
  }

  findBannerById(id: string): Promise<Banner | null> {
    return this.prisma.banner.findUnique({ where: { id } });
  }

  createBanner(data: BannerWriteData): Promise<Banner> {
    return this.prisma.banner.create({ data });
  }

  updateBanner(id: string, data: Partial<BannerWriteData>): Promise<Banner> {
    return this.prisma.banner.update({ where: { id }, data });
  }

  async getSettings(): Promise<Setting> {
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

  async updateSettings(data: SettingsUpdateData): Promise<Setting> {
    return this.prisma.setting.upsert({
      where: { id: 1 },
      update: data,
      create: {
        id: 1,
        deliveryFee: data.deliveryFee ?? 0,
        freeDeliveryAbove: data.freeDeliveryAbove ?? null,
        exchangeDays: data.exchangeDays ?? 7,
        dailyRevenueTarget: data.dailyRevenueTarget ?? 0,
      },
    });
  }
}
