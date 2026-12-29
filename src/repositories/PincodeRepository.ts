import type { Prisma, PrismaClient, ServiceablePincode } from '@prisma/client';

export interface PincodeStore {
  listActive(): Promise<ServiceablePincode[]>;
  isActive(pincode: string): Promise<boolean>;
  listAdmin(filter: {
    active?: boolean;
    query?: string;
    skip: number;
    take: number;
  }): Promise<{ items: ServiceablePincode[]; total: number }>;
  findByPincode(pincode: string): Promise<ServiceablePincode | null>;
  create(data: {
    pincode: string;
    area: string;
    city: string;
    active: boolean;
  }): Promise<ServiceablePincode>;
  update(
    pincode: string,
    data: { area?: string; city?: string; active?: boolean }
  ): Promise<ServiceablePincode>;
}

export class PincodeRepository implements PincodeStore {
  constructor(private readonly prisma: PrismaClient) {}

  listActive(): Promise<ServiceablePincode[]> {
    return this.prisma.serviceablePincode.findMany({
      where: { active: true },
      orderBy: { pincode: 'asc' },
    });
  }

  async isActive(pincode: string): Promise<boolean> {
    const row = await this.prisma.serviceablePincode.findUnique({
      where: { pincode },
      select: { active: true },
    });
    return Boolean(row?.active);
  }

  async listAdmin(filter: {
    active?: boolean;
    query?: string;
    skip: number;
    take: number;
  }): Promise<{ items: ServiceablePincode[]; total: number }> {
    const where: Prisma.ServiceablePincodeWhereInput = {};
    if (filter.active !== undefined) where.active = filter.active;
    if (filter.query) {
      where.OR = [
        { pincode: { contains: filter.query } },
        { area: { contains: filter.query, mode: 'insensitive' } },
        { city: { contains: filter.query, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.serviceablePincode.findMany({
        where,
        orderBy: { pincode: 'asc' },
        skip: filter.skip,
        take: filter.take,
      }),
      this.prisma.serviceablePincode.count({ where }),
    ]);
    return { items, total };
  }

  findByPincode(pincode: string): Promise<ServiceablePincode | null> {
    return this.prisma.serviceablePincode.findUnique({ where: { pincode } });
  }

  create(data: {
    pincode: string;
    area: string;
    city: string;
    active: boolean;
  }): Promise<ServiceablePincode> {
    return this.prisma.serviceablePincode.create({ data });
  }

  update(
    pincode: string,
    data: { area?: string; city?: string; active?: boolean }
  ): Promise<ServiceablePincode> {
    return this.prisma.serviceablePincode.update({
      where: { pincode },
      data,
    });
  }
}
