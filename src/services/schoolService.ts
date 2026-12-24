import type { School, SchoolBoard } from '@prisma/client';
import type { SchoolStore, SchoolUpdateData } from '../repositories/SchoolRepository';
import { toWebsiteProductDto, type WebsiteProductDto } from './productFormatters';
import type {
  AdminSchoolListQuery,
  CreateSchoolInput,
  PublicSchoolListQuery,
  UpdateSchoolInput,
} from '../validators/school.schema';
import { AppError } from '../utils/AppError';
import { buildPagination } from '../utils/pagination';
import { BOARD_LABELS, generateShortName, toSlug } from '../utils/slug';

export interface AssetAttacher {
  markAttached(url: string): Promise<void>;
}

export interface SchoolDto {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  board: SchoolBoard;
  boardLabel: string;
  affiliationCode: string | null;
  type: string | null;
  address: string | null;
  location: string | null;
  logoUrl: string | null;
  uniformColors: string[];
  classLevels: string[];
  showInCustomerApp: boolean;
  deliveryDays: number | null;
  productCount: number;
}

export interface SchoolDetailDto extends SchoolDto {
  uniforms: WebsiteProductDto[];
}

function toSchoolDto(school: School, productCount = 0): SchoolDto {
  return {
    id: school.id,
    slug: school.slug,
    name: school.name,
    shortName: school.shortName,
    board: school.board,
    boardLabel: BOARD_LABELS[school.board],
    affiliationCode: school.affiliationCode,
    type: school.type,
    address: school.address,
    location: school.location,
    logoUrl: school.logoUrl,
    uniformColors: school.uniformColors,
    classLevels: school.classLevels,
    showInCustomerApp: school.showInCustomerApp,
    deliveryDays: school.deliveryDays,
    productCount,
  };
}

export class SchoolService {
  constructor(
    private readonly schoolStore: SchoolStore,
    private readonly assetAttacher?: AssetAttacher
  ) {}

  async listPublic(query: PublicSchoolListQuery): Promise<{ items: SchoolDto[]; total: number }> {
    const { skip, limit } = buildPagination(query.page, query.limit);
    const { items, total } = await this.schoolStore.list({
      publicOnly: true,
      board: query.board,
      type: query.type,
      query: query.query,
      skip,
      take: limit,
    });
    return { items: items.map((s) => toSchoolDto(s, s.productCount ?? 0)), total };
  }

  async getPublicBySlug(slug: string): Promise<SchoolDetailDto> {
    const school = await this.schoolStore.findVisibleBySlug(slug);
    if (!school) {
      throw new AppError(404, 'NOT_FOUND', 'School not found');
    }
    return {
      ...toSchoolDto(school, school.productCount ?? 0),
      uniforms: (school.uniforms ?? []).map(toWebsiteProductDto),
    };
  }

  async listAdmin(query: AdminSchoolListQuery): Promise<{ items: SchoolDto[]; total: number }> {
    const { skip, limit } = buildPagination(query.page, query.limit);
    const { items, total } = await this.schoolStore.list({
      publicOnly: false,
      board: query.board,
      visible: query.visible,
      query: query.query,
      skip,
      take: limit,
    });
    return { items: items.map((s) => toSchoolDto(s, s.productCount ?? 0)), total };
  }

  async getAdminById(id: string): Promise<SchoolDto> {
    const school = await this.schoolStore.findActiveById(id);
    if (!school) {
      throw new AppError(404, 'NOT_FOUND', 'School not found');
    }
    return toSchoolDto(school, school.productCount ?? 0);
  }

  async create(input: CreateSchoolInput): Promise<SchoolDto> {
    const slug = input.slug
      ? await this.ensureExplicitSlugFree(input.slug)
      : await this.generateUniqueSlug(input.name);
    const shortName = input.shortName || generateShortName(input.name);

    const created = await this.schoolStore.create({
      slug,
      name: input.name,
      shortName,
      board: input.board,
      affiliationCode: input.affiliationCode ?? null,
      type: input.type ?? null,
      address: input.address ?? null,
      location: input.location ?? null,
      logoUrl: input.logoUrl ?? null,
      uniformColors: input.uniformColors ?? [],
      classLevels: input.classLevels ?? [],
      showInCustomerApp: input.showInCustomerApp ?? true,
      deliveryDays: input.deliveryDays ?? null,
    });

    if (created.logoUrl && this.assetAttacher) {
      await this.assetAttacher.markAttached(created.logoUrl);
    }

    return toSchoolDto(created, 0);
  }

  async update(id: string, input: UpdateSchoolInput): Promise<SchoolDto> {
    const existing = await this.schoolStore.findActiveById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'School not found');
    }

    const data: SchoolUpdateData = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.shortName !== undefined) data.shortName = input.shortName;
    if (input.board !== undefined) data.board = input.board;
    if (input.affiliationCode !== undefined) data.affiliationCode = input.affiliationCode;
    if (input.type !== undefined) data.type = input.type;
    if (input.address !== undefined) data.address = input.address;
    if (input.location !== undefined) data.location = input.location;
    if (input.logoUrl !== undefined) data.logoUrl = input.logoUrl;
    if (input.uniformColors !== undefined) data.uniformColors = input.uniformColors;
    if (input.classLevels !== undefined) data.classLevels = input.classLevels;
    if (input.showInCustomerApp !== undefined) data.showInCustomerApp = input.showInCustomerApp;
    if (input.deliveryDays !== undefined) data.deliveryDays = input.deliveryDays;

    if (input.slug !== undefined && input.slug !== existing.slug) {
      data.slug = await this.ensureExplicitSlugFree(input.slug, existing.id);
    }

    const updated = await this.schoolStore.update(id, data);

    if (input.logoUrl && this.assetAttacher) {
      await this.assetAttacher.markAttached(input.logoUrl);
    }

    return toSchoolDto(updated, 0);
  }

  async remove(id: string): Promise<void> {
    const existing = await this.schoolStore.findActiveById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'School not found');
    }
    await this.schoolStore.softDelete(id);
  }

  private async ensureExplicitSlugFree(slug: string, excludeId?: string): Promise<string> {
    const found = await this.schoolStore.findBySlugIncludingDeleted(slug);
    if (found && found.id !== excludeId) {
      throw new AppError(400, 'VALIDATION_ERROR', `Slug "${slug}" is already in use`);
    }
    return slug;
  }

  private async generateUniqueSlug(name: string): Promise<string> {
    const base = toSlug(name);
    let candidate = base;
    let suffix = 2;
    while (await this.schoolStore.findBySlugIncludingDeleted(candidate)) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    return candidate;
  }
}
