import type { Category, Gender, Prisma, PrismaClient, School } from '@prisma/client';
import type { ProductWithRelations } from '../services/productFormatters';

export const PRODUCT_INCLUDE = {
  school: {
    select: {
      id: true,
      slug: true,
      name: true,
      shortName: true,
      board: true,
      showInCustomerApp: true,
      deletedAt: true,
    },
  },
  category: {
    select: {
      id: true,
      slug: true,
      label: true,
    },
  },
  variants: { orderBy: { sizeSortOrder: 'asc' as const } },
  images: { orderBy: { sortOrder: 'asc' as const } },
};

export interface PublicProductFilter {
  categorySlug?: string;
  query?: string;
  schoolSlugOrId?: string;
  classLevels?: string[];
  skip: number;
  take: number;
}

export interface AdminProductFilter {
  query?: string;
  schoolId?: string;
  categorySlug?: string;
  draft?: boolean;
  skip: number;
  take: number;
}

export interface VariantCreateData {
  size: string;
  sizeSortOrder: number;
  color: string;
  sku: string;
  price: number; // paise
  mrp: number; // paise
  stock: number;
  lowStockThreshold: number;
}

export interface ProductCreateData {
  schoolId: string | null;
  categoryId: string;
  name: string;
  shortName: string;
  description: string | null;
  fabric: string | null;
  care: string | null;
  specs: Prisma.InputJsonValue;
  features: string[];
  gender: Gender;
  classLevels: string[];
  draft: boolean;
  inSet: boolean;
  photos: string[];
  variants: VariantCreateData[];
}

export interface ProductUpdateData {
  schoolId?: string | null;
  categoryId?: string;
  name?: string;
  shortName?: string;
  description?: string | null;
  fabric?: string | null;
  care?: string | null;
  specs?: Prisma.InputJsonValue;
  features?: string[];
  gender?: Gender;
  classLevels?: string[];
  draft?: boolean;
  inSet?: boolean;
  photos?: string[];
  variants?: Array<VariantCreateData & { id?: string }>;
}

export interface CategoryWithMinPrice extends Category {
  minPricePaise: number | null;
  productCount: number;
  imageUrl: string | null;
}

export interface CatalogStore {
  listCategoriesWithMinPrice(): Promise<CategoryWithMinPrice[]>;
  listCategories(): Promise<Category[]>;
  findCategoryBySlug(slug: string): Promise<Category | null>;
  findCategoryById(id: string): Promise<Category | null>;
  createCategory(data: { slug: string; label: string; sortOrder: number }): Promise<Category>;
  updateCategory(id: string, data: { slug?: string; label?: string; sortOrder?: number }): Promise<Category>;
  findSchoolById(id: string): Promise<School | null>;
  listPublicProducts(filter: PublicProductFilter): Promise<{ items: ProductWithRelations[]; total: number }>;
  listRecommendedProducts(limit: number): Promise<ProductWithRelations[]>;
  findPublicProductById(id: string): Promise<ProductWithRelations | null>;
  listAdminProducts(filter: AdminProductFilter): Promise<{ items: ProductWithRelations[]; total: number }>;
  findAdminProductById(id: string): Promise<ProductWithRelations | null>;
  createProduct(data: ProductCreateData): Promise<ProductWithRelations>;
  updateProduct(id: string, data: ProductUpdateData): Promise<ProductWithRelations>;
  softDeleteProduct(id: string): Promise<void>;
  skuExists(sku: string): Promise<boolean>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function publicVisibilityWhere(): Prisma.ProductWhereInput {
  return {
    draft: false,
    deletedAt: null,
    OR: [
      { schoolId: null },
      { school: { showInCustomerApp: true, deletedAt: null } },
    ],
  };
}

export class CatalogRepository implements CatalogStore {
  constructor(private readonly prisma: PrismaClient) {}

  async listCategoriesWithMinPrice(): Promise<CategoryWithMinPrice[]> {
    const categories = await this.prisma.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
    });

    const visibleProducts = await this.prisma.product.findMany({
      where: publicVisibilityWhere(),
      orderBy: [{ createdAt: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        categoryId: true,
        images: {
          orderBy: { sortOrder: 'asc' },
          take: 1,
          select: { url: true },
        },
      },
    });

    const catByProd = new Map<string, string>();
    const countByCat = new Map<string, number>();
    const imageByCat = new Map<string, string>();

    for (const p of visibleProducts) {
      catByProd.set(p.id, p.categoryId);
      countByCat.set(p.categoryId, (countByCat.get(p.categoryId) ?? 0) + 1);
      const firstUrl = p.images[0]?.url?.trim();
      if (firstUrl && !imageByCat.has(p.categoryId)) {
        imageByCat.set(p.categoryId, firstUrl);
      }
    }

    const minPrices =
      visibleProducts.length > 0
        ? await this.prisma.productVariant.groupBy({
            by: ['productId'],
            where: { productId: { in: visibleProducts.map((p) => p.id) } },
            _min: { price: true },
          })
        : [];

    const minByCat = new Map<string, number>();
    for (const row of minPrices) {
      const catId = catByProd.get(row.productId);
      const val = row._min.price;
      if (!catId || val === null) continue;
      const cur = minByCat.get(catId);
      if (cur === undefined || val < cur) minByCat.set(catId, val);
    }

    return categories.map((c) => ({
      ...c,
      minPricePaise: minByCat.get(c.id) ?? null,
      productCount: countByCat.get(c.id) ?? 0,
      imageUrl: imageByCat.get(c.id) ?? null,
    }));
  }

  listCategories(): Promise<Category[]> {
    return this.prisma.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
    });
  }

  findCategoryBySlug(slug: string): Promise<Category | null> {
    return this.prisma.category.findUnique({ where: { slug } });
  }

  findCategoryById(id: string): Promise<Category | null> {
    return this.prisma.category.findUnique({ where: { id } });
  }

  createCategory(data: { slug: string; label: string; sortOrder: number }): Promise<Category> {
    return this.prisma.category.create({ data });
  }

  updateCategory(
    id: string,
    data: { slug?: string; label?: string; sortOrder?: number }
  ): Promise<Category> {
    return this.prisma.category.update({ where: { id }, data });
  }

  findSchoolById(id: string): Promise<School | null> {
    return this.prisma.school.findFirst({ where: { id, deletedAt: null } });
  }

  async listPublicProducts(
    filter: PublicProductFilter
  ): Promise<{ items: ProductWithRelations[]; total: number }> {
    const andClauses: Prisma.ProductWhereInput[] = [publicVisibilityWhere()];

    if (filter.categorySlug) {
      andClauses.push({ category: { slug: filter.categorySlug } });
    }
    if (filter.schoolSlugOrId) {
      if (UUID_REGEX.test(filter.schoolSlugOrId)) {
        andClauses.push({ schoolId: filter.schoolSlugOrId });
      } else {
        andClauses.push({ school: { slug: filter.schoolSlugOrId } });
      }
    }
    if (filter.classLevels && filter.classLevels.length > 0) {
      andClauses.push({ classLevels: { hasSome: filter.classLevels } });
    }
    if (filter.query && filter.query.trim()) {
      const q = filter.query.trim();
      andClauses.push({
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { shortName: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    const where: Prisma.ProductWhereInput = { AND: andClauses };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        include: PRODUCT_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { name: 'asc' }],
        skip: filter.skip,
        take: filter.take,
      }),
      this.prisma.product.count({ where }),
    ]);
    return { items, total };
  }

  listRecommendedProducts(limit: number): Promise<ProductWithRelations[]> {
    return this.prisma.product.findMany({
      where: publicVisibilityWhere(),
      include: PRODUCT_INCLUDE,
      orderBy: [{ inSet: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    });
  }

  findPublicProductById(id: string): Promise<ProductWithRelations | null> {
    return this.prisma.product.findFirst({
      where: {
        AND: [{ id }, publicVisibilityWhere()],
      },
      include: PRODUCT_INCLUDE,
    });
  }

  async listAdminProducts(
    filter: AdminProductFilter
  ): Promise<{ items: ProductWithRelations[]; total: number }> {
    const where: Prisma.ProductWhereInput = { deletedAt: null };
    if (filter.schoolId) where.schoolId = filter.schoolId;
    if (filter.draft !== undefined) where.draft = filter.draft;
    if (filter.categorySlug) where.category = { slug: filter.categorySlug };
    if (filter.query && filter.query.trim()) {
      const q = filter.query.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { shortName: { contains: q, mode: 'insensitive' } },
        { variants: { some: { sku: { contains: q, mode: 'insensitive' } } } },
      ];
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        include: PRODUCT_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { name: 'asc' }],
        skip: filter.skip,
        take: filter.take,
      }),
      this.prisma.product.count({ where }),
    ]);
    return { items, total };
  }

  findAdminProductById(id: string): Promise<ProductWithRelations | null> {
    return this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      include: PRODUCT_INCLUDE,
    });
  }

  createProduct(data: ProductCreateData): Promise<ProductWithRelations> {
    return this.prisma.product.create({
      data: {
        schoolId: data.schoolId,
        categoryId: data.categoryId,
        name: data.name,
        shortName: data.shortName,
        description: data.description,
        fabric: data.fabric,
        care: data.care,
        specs: data.specs,
        features: data.features,
        gender: data.gender,
        classLevels: data.classLevels,
        draft: data.draft,
        inSet: data.inSet,
        images: {
          create: data.photos.map((url, idx) => ({ url, sortOrder: idx })),
        },
        variants: {
          create: data.variants,
        },
      },
      include: PRODUCT_INCLUDE,
    });
  }

  async updateProduct(id: string, data: ProductUpdateData): Promise<ProductWithRelations> {
    return this.prisma.$transaction(async (tx) => {
      const { photos, variants, ...scalar } = data;
      if (Object.keys(scalar).length > 0) {
        await tx.product.update({
          where: { id },
          data: scalar,
        });
      }

      if (photos !== undefined) {
        await tx.productImage.deleteMany({ where: { productId: id } });
        if (photos.length > 0) {
          await tx.productImage.createMany({
            data: photos.map((url, idx) => ({ productId: id, url, sortOrder: idx })),
          });
        }
      }

      if (variants !== undefined) {
        const keepIds = variants.map((v) => v.id).filter((x): x is string => Boolean(x));
        await tx.productVariant.deleteMany({
          where: {
            productId: id,
            ...(keepIds.length > 0 ? { id: { notIn: keepIds } } : {}),
          },
        });

        for (const v of variants) {
          if (v.id) {
            await tx.productVariant.updateMany({
              where: { id: v.id, productId: id },
              data: {
                size: v.size,
                sizeSortOrder: v.sizeSortOrder,
                color: v.color,
                price: v.price,
                mrp: v.mrp,
                stock: v.stock,
                lowStockThreshold: v.lowStockThreshold,
              },
            });
          } else {
            await tx.productVariant.create({
              data: {
                productId: id,
                size: v.size,
                sizeSortOrder: v.sizeSortOrder,
                color: v.color,
                sku: v.sku,
                price: v.price,
                mrp: v.mrp,
                stock: v.stock,
                lowStockThreshold: v.lowStockThreshold,
              },
            });
          }
        }
      }

      return tx.product.findUniqueOrThrow({
        where: { id },
        include: PRODUCT_INCLUDE,
      });
    });
  }

  async softDeleteProduct(id: string): Promise<void> {
    await this.prisma.product.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  async skuExists(sku: string): Promise<boolean> {
    const found = await this.prisma.productVariant.findUnique({
      where: { sku },
      select: { id: true },
    });
    return Boolean(found);
  }
}
