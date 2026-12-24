import type { Prisma, PrismaClient, School, SchoolBoard } from '@prisma/client';
import type { ProductWithRelations } from '../services/productFormatters';
import { PRODUCT_INCLUDE } from './CatalogRepository';

export type SchoolWithProductCount = School & {
  productCount?: number;
};

export interface SchoolListFilter {
  publicOnly: boolean;
  query?: string;
  board?: SchoolBoard;
  type?: string;
  visible?: boolean;
  skip: number;
  take: number;
}

export interface SchoolCreateData {
  slug: string;
  name: string;
  shortName: string;
  board: SchoolBoard;
  affiliationCode?: string | null;
  type?: string | null;
  address?: string | null;
  location?: string | null;
  logoUrl?: string | null;
  uniformColors?: string[];
  classLevels?: string[];
  showInCustomerApp?: boolean;
  deliveryDays?: number | null;
}

export type SchoolUpdateData = Partial<SchoolCreateData>;

export interface SchoolStore {
  list(filter: SchoolListFilter): Promise<{ items: SchoolWithProductCount[]; total: number }>;
  findVisibleBySlug(slug: string): Promise<(SchoolWithProductCount & { uniforms?: ProductWithRelations[] }) | null>;
  findActiveById(id: string): Promise<SchoolWithProductCount | null>;
  findBySlugIncludingDeleted(slug: string): Promise<School | null>;
  create(data: SchoolCreateData): Promise<School>;
  update(id: string, data: SchoolUpdateData): Promise<School>;
  softDelete(id: string): Promise<void>;
}

export class SchoolRepository implements SchoolStore {
  constructor(private readonly prisma: PrismaClient) {}

  async list(filter: SchoolListFilter): Promise<{ items: SchoolWithProductCount[]; total: number }> {
    const where: Prisma.SchoolWhereInput = {
      deletedAt: null,
    };

    if (filter.publicOnly) {
      where.showInCustomerApp = true;
    } else if (filter.visible !== undefined) {
      where.showInCustomerApp = filter.visible;
    }

    if (filter.board) {
      where.board = filter.board;
    }

    if (filter.type) {
      where.type = { equals: filter.type, mode: 'insensitive' };
    }

    if (filter.query && filter.query.trim()) {
      const q = filter.query.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { shortName: { contains: q, mode: 'insensitive' } },
        { location: { contains: q, mode: 'insensitive' } },
        { address: { contains: q, mode: 'insensitive' } },
        { slug: { contains: q, mode: 'insensitive' } },
      ];
    }

    const productCountWhere: Prisma.ProductWhereInput = filter.publicOnly
      ? { deletedAt: null, draft: false }
      : { deletedAt: null };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.school.findMany({
        where,
        include: {
          _count: {
            select: { products: { where: productCountWhere } },
          },
        },
        orderBy: [{ name: 'asc' }, { createdAt: 'desc' }],
        skip: filter.skip,
        take: filter.take,
      }),
      this.prisma.school.count({ where }),
    ]);

    return {
      items: items.map(({ _count, ...school }) => ({
        ...school,
        productCount: _count.products,
      })),
      total,
    };
  }

  async findVisibleBySlug(
    slug: string
  ): Promise<(SchoolWithProductCount & { uniforms?: ProductWithRelations[] }) | null> {
    const found = await this.prisma.school.findFirst({
      where: {
        slug,
        showInCustomerApp: true,
        deletedAt: null,
      },
      include: {
        products: {
          where: { deletedAt: null, draft: false },
          include: PRODUCT_INCLUDE,
          orderBy: [{ inSet: 'desc' }, { createdAt: 'desc' }],
        },
      },
    });
    if (!found) return null;
    const { products, ...school } = found;
    return {
      ...school,
      productCount: products.length,
      uniforms: products,
    };
  }

  async findActiveById(id: string): Promise<SchoolWithProductCount | null> {
    const found = await this.prisma.school.findFirst({
      where: {
        id,
        deletedAt: null,
      },
      include: {
        _count: {
          select: { products: { where: { deletedAt: null } } },
        },
      },
    });
    if (!found) return null;
    const { _count, ...school } = found;
    return {
      ...school,
      productCount: _count.products,
    };
  }

  findBySlugIncludingDeleted(slug: string): Promise<School | null> {
    return this.prisma.school.findUnique({ where: { slug } });
  }

  create(data: SchoolCreateData): Promise<School> {
    return this.prisma.school.create({ data });
  }

  update(id: string, data: SchoolUpdateData): Promise<School> {
    return this.prisma.school.update({
      where: { id },
      data,
    });
  }

  async softDelete(id: string): Promise<void> {
    await this.prisma.school.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }
}
