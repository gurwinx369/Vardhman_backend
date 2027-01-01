import type { Category } from '@prisma/client';
import type { CatalogStore, ProductUpdateData } from '../repositories/CatalogRepository';
import type { AssetAttacher } from './schoolService';
import type { CacheRevalidator } from './cacheRevalidator';
import type { AuditLogger } from './auditService';
import {
  toAdminProductDto,
  toWebsiteProductDto,
  type AdminProductDto,
  type WebsiteProductDto,
} from './productFormatters';
import {
  STAGE_CLASS_MAP,
  type AdminProductListQuery,
  type CreateCategoryInput,
  type CreateProductInput,
  type PublicProductListQuery,
  type UpdateCategoryInput,
  type UpdateProductInput,
} from '../validators/catalog.schema';
import { AppError } from '../utils/AppError';
import { buildPagination } from '../utils/pagination';
import { paiseToRupees, rupeesToPaise } from '../utils/money';
import { generateSku } from '../utils/sku';

export interface PublicCategoryDto {
  id: string;
  slug: string;
  label: string;
  sortOrder: number;
  minPrice: number | null;
  productCount: number;
  image: string | null;
}

function sanitizePublicImageUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/api/v1/')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

export class CatalogService {
  constructor(
    private readonly catalogStore: CatalogStore,
    private readonly assetAttacher?: AssetAttacher,
    private readonly cacheRevalidator?: CacheRevalidator,
    private readonly auditLogger?: AuditLogger
  ) {}

  async listPublicCategories(): Promise<PublicCategoryDto[]> {
    const categories = await this.catalogStore.listCategoriesWithMinPrice();
    return categories.map((c) => ({
      id: c.id,
      slug: c.slug,
      label: c.label,
      sortOrder: c.sortOrder,
      minPrice: c.minPricePaise !== null ? paiseToRupees(c.minPricePaise) : null,
      productCount: c.productCount,
      image: sanitizePublicImageUrl(c.imageUrl),
    }));
  }

  listAdminCategories(): Promise<Category[]> {
    return this.catalogStore.listCategories();
  }

  async createCategory(input: CreateCategoryInput): Promise<Category> {
    const existing = await this.catalogStore.findCategoryBySlug(input.slug);
    if (existing) {
      throw new AppError(400, 'VALIDATION_ERROR', `Category slug "${input.slug}" already exists`);
    }
    const created = await this.catalogStore.createCategory(input);
    await this.cacheRevalidator?.revalidate(['categories']);
    return created;
  }

  async updateCategory(id: string, input: UpdateCategoryInput): Promise<Category> {
    const existing = await this.catalogStore.findCategoryById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Category not found');
    }
    if (input.slug && input.slug !== existing.slug) {
      const clash = await this.catalogStore.findCategoryBySlug(input.slug);
      if (clash) {
        throw new AppError(400, 'VALIDATION_ERROR', `Category slug "${input.slug}" already exists`);
      }
    }
    const updated = await this.catalogStore.updateCategory(id, input);
    await this.cacheRevalidator?.revalidate(['categories', 'products']);
    return updated;
  }

  async listPublicProducts(
    query: PublicProductListQuery
  ): Promise<{ items: WebsiteProductDto[]; total: number }> {
    const { skip, limit } = buildPagination(query.page, query.limit);
    let classLevels: string[] | undefined;
    if (query.class) {
      classLevels = [query.class];
    } else if (query.stage) {
      classLevels = STAGE_CLASS_MAP[query.stage];
    }

    const { items, total } = await this.catalogStore.listPublicProducts({
      categorySlug: query.category,
      query: query.query,
      schoolSlugOrId: query.school,
      classLevels,
      skip,
      take: limit,
    });
    return { items: items.map(toWebsiteProductDto), total };
  }

  async listRecommendedProducts(limit: number): Promise<WebsiteProductDto[]> {
    const items = await this.catalogStore.listRecommendedProducts(limit);
    return items.map(toWebsiteProductDto);
  }

  async getPublicProductById(id: string): Promise<WebsiteProductDto> {
    const product = await this.catalogStore.findPublicProductById(id);
    if (!product) {
      throw new AppError(404, 'NOT_FOUND', 'Product not found');
    }
    return toWebsiteProductDto(product);
  }

  async listAdminProducts(
    query: AdminProductListQuery
  ): Promise<{ items: AdminProductDto[]; total: number }> {
    const { skip, limit } = buildPagination(query.page, query.limit);
    const { items, total } = await this.catalogStore.listAdminProducts({
      query: query.query,
      schoolId: query.schoolId,
      categorySlug: query.category,
      draft: query.draft,
      skip,
      take: limit,
    });
    return { items: items.map(toAdminProductDto), total };
  }

  async getAdminProductById(id: string): Promise<AdminProductDto> {
    const product = await this.catalogStore.findAdminProductById(id);
    if (!product) {
      throw new AppError(404, 'NOT_FOUND', 'Product not found');
    }
    return toAdminProductDto(product);
  }

  async createProduct(input: CreateProductInput): Promise<AdminProductDto> {
    const category = await this.catalogStore.findCategoryBySlug(input.category);
    if (!category) {
      throw new AppError(400, 'VALIDATION_ERROR', `Unknown category "${input.category}"`);
    }

    let schoolCode: string | null = null;
    if (input.schoolId) {
      const school = await this.catalogStore.findSchoolById(input.schoolId);
      if (!school) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Referenced school not found');
      }
      schoolCode = school.shortName || school.slug;
    }

    const variants = [];
    for (const v of input.variants) {
      const sku = await this.generateUniqueSku(schoolCode, category.slug, v.size);
      variants.push({
        size: v.size,
        sizeSortOrder: v.sizeSortOrder,
        color: v.color,
        sku,
        price: rupeesToPaise(v.price),
        mrp: rupeesToPaise(v.mrp),
        stock: v.stock,
        lowStockThreshold: v.lowStockThreshold,
      });
    }

    const created = await this.catalogStore.createProduct({
      schoolId: input.schoolId ?? null,
      categoryId: category.id,
      name: input.name,
      shortName: input.shortName || input.name.slice(0, 32).trim(),
      description: input.description ?? null,
      fabric: input.fabric ?? null,
      care: input.care ?? null,
      specs: input.specs ?? {},
      features: input.features ?? [],
      gender: input.gender,
      classLevels: input.classLevels ?? [],
      draft: input.draft,
      inSet: input.inSet,
      photos: input.photos ?? [],
      variants,
    });

    if (this.assetAttacher) {
      for (const url of input.photos ?? []) {
        await this.assetAttacher.markAttached(url);
      }
    }

    await this.cacheRevalidator?.revalidate(['products', 'categories', 'schools']);
    return toAdminProductDto(created);
  }

  async updateProduct(
    id: string,
    input: UpdateProductInput,
    actorId?: string
  ): Promise<AdminProductDto> {
    const existing = await this.catalogStore.findAdminProductById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Product not found');
    }

    const data: ProductUpdateData = {};
    let categorySlug = existing.category.slug;
    let schoolCode = existing.school?.shortName ?? existing.school?.slug ?? null;

    if (input.category !== undefined) {
      const cat = await this.catalogStore.findCategoryBySlug(input.category);
      if (!cat) {
        throw new AppError(400, 'VALIDATION_ERROR', `Unknown category "${input.category}"`);
      }
      data.categoryId = cat.id;
      categorySlug = cat.slug;
    }

    if (input.schoolId !== undefined) {
      if (input.schoolId === null) {
        data.schoolId = null;
        schoolCode = null;
      } else {
        const school = await this.catalogStore.findSchoolById(input.schoolId);
        if (!school) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Referenced school not found');
        }
        data.schoolId = school.id;
        schoolCode = school.shortName || school.slug;
      }
    }

    if (input.name !== undefined) data.name = input.name;
    if (input.shortName !== undefined) data.shortName = input.shortName;
    if (input.description !== undefined) data.description = input.description;
    if (input.fabric !== undefined) data.fabric = input.fabric;
    if (input.care !== undefined) data.care = input.care;
    if (input.specs !== undefined) data.specs = input.specs;
    if (input.features !== undefined) data.features = input.features;
    if (input.gender !== undefined) data.gender = input.gender;
    if (input.classLevels !== undefined) data.classLevels = input.classLevels;
    if (input.draft !== undefined) data.draft = input.draft;
    if (input.inSet !== undefined) data.inSet = input.inSet;
    if (input.photos !== undefined) data.photos = input.photos;

    if (input.variants !== undefined) {
      const mapped = [];
      for (const v of input.variants) {
        const sku = v.id
          ? existing.variants.find((ev) => ev.id === v.id)?.sku ??
            (await this.generateUniqueSku(schoolCode, categorySlug, v.size))
          : await this.generateUniqueSku(schoolCode, categorySlug, v.size);
        mapped.push({
          id: v.id,
          size: v.size,
          sizeSortOrder: v.sizeSortOrder,
          color: v.color,
          sku,
          price: rupeesToPaise(v.price),
          mrp: rupeesToPaise(v.mrp),
          stock: v.stock,
          lowStockThreshold: v.lowStockThreshold,
        });
      }
      data.variants = mapped;
    }

    const updated = await this.catalogStore.updateProduct(id, data);

    if (input.photos && this.assetAttacher) {
      for (const url of input.photos) {
        await this.assetAttacher.markAttached(url);
      }
    }

    await this.cacheRevalidator?.revalidate(['products', 'categories', 'schools']);
    if (this.auditLogger && input.variants !== undefined) {
      const beforePrices = existing.variants.map((v) => ({ id: v.id, size: v.size, price: paiseToRupees(v.price), mrp: paiseToRupees(v.mrp) }));
      const afterPrices = updated.variants.map((v) => ({ id: v.id, size: v.size, price: paiseToRupees(v.price), mrp: paiseToRupees(v.mrp) }));
      await this.auditLogger.log({
        actorId: actorId ?? null,
        action: 'PRODUCT_PRICE_UPDATED',
        entity: 'product',
        entityId: id,
        before: { variants: beforePrices },
        after: { variants: afterPrices },
      });
    }
    return toAdminProductDto(updated);
  }

  async removeProduct(id: string): Promise<void> {
    const existing = await this.catalogStore.findAdminProductById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Product not found');
    }
    await this.catalogStore.softDeleteProduct(id);
    await this.cacheRevalidator?.revalidate(['products', 'categories', 'schools']);
  }

  private async generateUniqueSku(
    schoolCode: string | null,
    categorySlug: string,
    size: string
  ): Promise<string> {
    for (let i = 0; i < 8; i += 1) {
      const candidate = generateSku(schoolCode, categorySlug, size);
      if (!(await this.catalogStore.skuExists(candidate))) return candidate;
    }
    throw new AppError(500, 'INTERNAL_ERROR', 'Could not generate unique SKU');
  }
}
