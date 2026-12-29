import type { Banner, Coupon, Setting } from '@prisma/client';
import type { BundleWithRelations, ContentStore, CouponWriteData } from '../repositories/ContentRepository';
import type { AssetAttacher } from './schoolService';
import type { CacheRevalidator } from './cacheRevalidator';
import { toWebsiteProductDto, type WebsiteProductDto } from './productFormatters';
import type {
  CreateBannerInput,
  CreateBundleInput,
  CreateCouponInput,
  UpdateBannerInput,
  UpdateBundleInput,
  UpdateCouponInput,
  UpdateSettingsInput,
} from '../validators/content.schema';
import { AppError } from '../utils/AppError';
import { buildPagination } from '../utils/pagination';
import { paiseToRupees, rupeesToPaise } from '../utils/money';

export interface CouponDto {
  id: string;
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  minOrder: number;
  maxDiscount: number | null;
  usageLimit: number | null;
  perUserLimit: number | null;
  validFrom: string;
  validUntil: string;
  active: boolean;
}

export interface BundleDto {
  id: string;
  schoolId: string | null;
  school: string;
  name: string;
  price: number;
  mrp: number;
  active: boolean;
  items: Array<{
    qty: number;
    product: WebsiteProductDto;
  }>;
}

export interface PublicSettingsDto {
  deliveryFee: number;
  freeDeliveryAbove: number | null;
  exchangeDays: number;
}

export interface AdminSettingsDto extends PublicSettingsDto {
  dailyRevenueTarget: number;
  shopContactPhone: string | null;
}

export interface CouponValidationResult {
  couponId: string;
  code: string;
  discountPaise: number;
}

function toCouponDto(c: Coupon): CouponDto {
  return {
    id: c.id,
    code: c.code,
    type: c.type,
    value: c.type === 'percent' ? c.value : paiseToRupees(c.value),
    minOrder: paiseToRupees(c.minOrder),
    maxDiscount: c.maxDiscount !== null ? paiseToRupees(c.maxDiscount) : null,
    usageLimit: c.usageLimit,
    perUserLimit: c.perUserLimit,
    validFrom: c.validFrom.toISOString(),
    validUntil: c.validUntil.toISOString(),
    active: c.active,
  };
}

function toBundleDto(b: BundleWithRelations): BundleDto {
  return {
    id: b.id,
    schoolId: b.schoolId,
    school: b.school?.shortName ?? b.school?.name ?? 'Universal',
    name: b.name,
    price: paiseToRupees(b.price),
    mrp: paiseToRupees(b.mrp),
    active: b.active,
    items: b.items
      .filter((it) => !it.product.deletedAt)
      .map((it) => ({
        qty: it.qty,
        product: toWebsiteProductDto(it.product),
      })),
  };
}

function toPublicSettingsDto(s: Setting): PublicSettingsDto {
  return {
    deliveryFee: paiseToRupees(s.deliveryFee),
    freeDeliveryAbove: s.freeDeliveryAbove !== null ? paiseToRupees(s.freeDeliveryAbove) : null,
    exchangeDays: s.exchangeDays,
  };
}

function toAdminSettingsDto(s: Setting): AdminSettingsDto {
  return {
    ...toPublicSettingsDto(s),
    dailyRevenueTarget: paiseToRupees(s.dailyRevenueTarget),
    shopContactPhone: s.shopContactPhone ?? null,
  };
}

export class ContentService {
  constructor(
    private readonly contentStore: ContentStore,
    private readonly assetAttacher?: AssetAttacher,
    private readonly cacheRevalidator?: CacheRevalidator
  ) {}

  /**
   * Reusable server-side coupon validator for Module 9 checkout quote & order creation.
   * Throws 422 COUPON_INVALID on any failure; returns discount strictly in integer paise.
   */
  async validateAndComputeCouponDiscount(
    rawCode: string,
    userId: string,
    subtotalPaise: number,
    now: Date = new Date()
  ): Promise<CouponValidationResult> {
    const code = rawCode.trim().toUpperCase();
    const coupon = await this.contentStore.findCouponByCode(code);

    if (!coupon || !coupon.active) {
      throw new AppError(422, 'COUPON_INVALID', 'Coupon is invalid or inactive');
    }
    if (now < coupon.validFrom || now > coupon.validUntil) {
      throw new AppError(422, 'COUPON_INVALID', 'Coupon has expired or is not active yet');
    }
    if (subtotalPaise < coupon.minOrder) {
      throw new AppError(
        422,
        'COUPON_INVALID',
        `Minimum order of ₹${paiseToRupees(coupon.minOrder)} required for this coupon`
      );
    }
    if (coupon.usageLimit !== null) {
      const used = await this.contentStore.countCouponRedemptions(coupon.id);
      if (used >= coupon.usageLimit) {
        throw new AppError(422, 'COUPON_INVALID', 'Coupon usage limit reached');
      }
    }
    if (coupon.perUserLimit !== null) {
      const userUsed = await this.contentStore.countCouponRedemptions(coupon.id, userId);
      if (userUsed >= coupon.perUserLimit) {
        throw new AppError(422, 'COUPON_INVALID', 'You have already used this coupon');
      }
    }

    let discountPaise =
      coupon.type === 'percent'
        ? Math.floor((subtotalPaise * coupon.value) / 100)
        : coupon.value;

    if (coupon.maxDiscount !== null) {
      discountPaise = Math.min(discountPaise, coupon.maxDiscount);
    }
    discountPaise = Math.max(0, Math.min(discountPaise, subtotalPaise));

    return {
      couponId: coupon.id,
      code: coupon.code,
      discountPaise,
    };
  }

  async listCoupons(page?: number, limit?: number): Promise<{ items: CouponDto[]; total: number }> {
    const pg = buildPagination(page, limit);
    const { items, total } = await this.contentStore.listCoupons(pg.skip, pg.limit);
    return { items: items.map(toCouponDto), total };
  }

  async createCoupon(input: CreateCouponInput): Promise<CouponDto> {
    const existing = await this.contentStore.findCouponByCode(input.code);
    if (existing) {
      throw new AppError(400, 'VALIDATION_ERROR', `Coupon code "${input.code}" already exists`);
    }
    const created = await this.contentStore.createCoupon({
      code: input.code,
      type: input.type,
      value: input.type === 'percent' ? Math.round(input.value) : rupeesToPaise(input.value),
      minOrder: rupeesToPaise(input.minOrder),
      maxDiscount: input.maxDiscount !== undefined && input.maxDiscount !== null ? rupeesToPaise(input.maxDiscount) : null,
      usageLimit: input.usageLimit ?? null,
      perUserLimit: input.perUserLimit ?? null,
      validFrom: input.validFrom,
      validUntil: input.validUntil,
      active: input.active,
    });
    return toCouponDto(created);
  }

  async updateCoupon(id: string, input: UpdateCouponInput): Promise<CouponDto> {
    const existing = await this.contentStore.findCouponById(id);
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Coupon not found');

    const effectiveType = input.type ?? existing.type;
    const effectiveFrom = input.validFrom ?? existing.validFrom;
    const effectiveUntil = input.validUntil ?? existing.validUntil;
    if (effectiveUntil <= effectiveFrom) {
      throw new AppError(400, 'VALIDATION_ERROR', 'validUntil must be after validFrom');
    }
    if (effectiveType === 'percent' && input.value !== undefined && input.value > 100) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Percentage coupon value cannot exceed 100');
    }
    if (input.code && input.code !== existing.code) {
      const clash = await this.contentStore.findCouponByCode(input.code);
      if (clash) throw new AppError(400, 'VALIDATION_ERROR', `Coupon code "${input.code}" already exists`);
    }

    const data: Partial<CouponWriteData> = {};
    if (input.code !== undefined) data.code = input.code;
    if (input.type !== undefined) data.type = input.type;
    if (input.value !== undefined) {
      data.value = effectiveType === 'percent' ? Math.round(input.value) : rupeesToPaise(input.value);
    }
    if (input.minOrder !== undefined) data.minOrder = rupeesToPaise(input.minOrder);
    if (input.maxDiscount !== undefined) {
      data.maxDiscount = input.maxDiscount !== null ? rupeesToPaise(input.maxDiscount) : null;
    }
    if (input.usageLimit !== undefined) data.usageLimit = input.usageLimit;
    if (input.perUserLimit !== undefined) data.perUserLimit = input.perUserLimit;
    if (input.validFrom !== undefined) data.validFrom = input.validFrom;
    if (input.validUntil !== undefined) data.validUntil = input.validUntil;
    if (input.active !== undefined) data.active = input.active;

    const updated = await this.contentStore.updateCoupon(id, data);
    return toCouponDto(updated);
  }

  async listPublicBundles(): Promise<BundleDto[]> {
    const { items } = await this.contentStore.listBundles(true, 0, 100);
    return items.map(toBundleDto);
  }

  async listAdminBundles(page?: number, limit?: number): Promise<{ items: BundleDto[]; total: number }> {
    const pg = buildPagination(page, limit);
    const { items, total } = await this.contentStore.listBundles(false, pg.skip, pg.limit);
    return { items: items.map(toBundleDto), total };
  }

  async createBundle(input: CreateBundleInput): Promise<BundleDto> {
    if (input.schoolId) {
      const school = await this.contentStore.findActiveSchool(input.schoolId);
      if (!school) throw new AppError(400, 'VALIDATION_ERROR', 'Referenced school not found');
    }
    const prodIds = input.items.map((it) => it.productId);
    const validCount = await this.contentStore.countActiveProducts(prodIds);
    if (validCount !== prodIds.length) {
      throw new AppError(400, 'VALIDATION_ERROR', 'One or more bundle products were not found');
    }

    const created = await this.contentStore.createBundle({
      schoolId: input.schoolId ?? null,
      name: input.name,
      price: rupeesToPaise(input.price),
      mrp: rupeesToPaise(input.mrp),
      active: input.active,
      items: input.items,
    });
    await this.cacheRevalidator?.revalidate(['bundles']);
    return toBundleDto(created);
  }

  async updateBundle(id: string, input: UpdateBundleInput): Promise<BundleDto> {
    const existing = await this.contentStore.findBundleById(id);
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Bundle not found');

    const nextPrice = input.price !== undefined ? rupeesToPaise(input.price) : existing.price;
    const nextMrp = input.mrp !== undefined ? rupeesToPaise(input.mrp) : existing.mrp;
    if (nextPrice > nextMrp) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Bundle price must not exceed MRP');
    }
    if (input.schoolId) {
      const school = await this.contentStore.findActiveSchool(input.schoolId);
      if (!school) throw new AppError(400, 'VALIDATION_ERROR', 'Referenced school not found');
    }
    if (input.items) {
      const prodIds = input.items.map((it) => it.productId);
      const validCount = await this.contentStore.countActiveProducts(prodIds);
      if (validCount !== prodIds.length) {
        throw new AppError(400, 'VALIDATION_ERROR', 'One or more bundle products were not found');
      }
    }

    const updated = await this.contentStore.updateBundle(id, {
      ...(input.schoolId !== undefined ? { schoolId: input.schoolId } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.price !== undefined ? { price: nextPrice } : {}),
      ...(input.mrp !== undefined ? { mrp: nextMrp } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.items !== undefined ? { items: input.items } : {}),
    });
    await this.cacheRevalidator?.revalidate(['bundles']);
    return toBundleDto(updated);
  }

  listPublicBanners(): Promise<Banner[]> {
    return this.contentStore.listBanners(true);
  }

  listAdminBanners(): Promise<Banner[]> {
    return this.contentStore.listBanners(false);
  }

  async createBanner(input: CreateBannerInput): Promise<Banner> {
    const created = await this.contentStore.createBanner(input);
    await this.assetAttacher?.markAttached(created.imageUrl);
    await this.cacheRevalidator?.revalidate(['banners']);
    return created;
  }

  async updateBanner(id: string, input: UpdateBannerInput): Promise<Banner> {
    const existing = await this.contentStore.findBannerById(id);
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Banner not found');
    const updated = await this.contentStore.updateBanner(id, input);
    if (input.imageUrl) await this.assetAttacher?.markAttached(input.imageUrl);
    await this.cacheRevalidator?.revalidate(['banners']);
    return updated;
  }

  async getPublicSettings(): Promise<PublicSettingsDto> {
    return toPublicSettingsDto(await this.contentStore.getSettings());
  }

  async getAdminSettings(): Promise<AdminSettingsDto> {
    return toAdminSettingsDto(await this.contentStore.getSettings());
  }

  async updateSettings(input: UpdateSettingsInput): Promise<AdminSettingsDto> {
    const data: {
      deliveryFee?: number;
      freeDeliveryAbove?: number | null;
      exchangeDays?: number;
      dailyRevenueTarget?: number;
      shopContactPhone?: string | null;
    } = {};
    if (input.deliveryFee !== undefined) data.deliveryFee = rupeesToPaise(input.deliveryFee);
    if (input.freeDeliveryAbove !== undefined) {
      data.freeDeliveryAbove =
        input.freeDeliveryAbove !== null ? rupeesToPaise(input.freeDeliveryAbove) : null;
    }
    if (input.exchangeDays !== undefined) data.exchangeDays = input.exchangeDays;
    if (input.dailyRevenueTarget !== undefined) {
      data.dailyRevenueTarget = rupeesToPaise(input.dailyRevenueTarget);
    }
    if (input.shopContactPhone !== undefined) {
      data.shopContactPhone = input.shopContactPhone;
    }

    const updated = await this.contentStore.updateSettings(data);
    await this.cacheRevalidator?.revalidate(['settings']);
    return toAdminSettingsDto(updated);
  }
}
