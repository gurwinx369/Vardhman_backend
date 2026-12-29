import type { ServiceablePincode } from '@prisma/client';
import type { PincodeStore } from '../repositories/PincodeRepository';
import type { AuditLogger } from './auditService';
import type {
  AdminPincodeListQuery,
  CreatePincodeInput,
  UpdatePincodeInput,
} from '../validators/pincode.schema';
import { AppError } from '../utils/AppError';
import { buildPagination } from '../utils/pagination';

export interface PublicPincodeDto {
  pincode: string;
  area: string;
  city: string;
}

export interface PincodeChecker {
  isServiceable(pincode: string): Promise<boolean>;
  assertServiceable(pincode: string): Promise<void>;
}

export class PincodeService implements PincodeChecker {
  constructor(
    private readonly store: PincodeStore,
    private readonly auditLogger?: AuditLogger
  ) {}

  async listPublic(): Promise<PublicPincodeDto[]> {
    const rows = await this.store.listActive();
    return rows.map((r) => ({ pincode: r.pincode, area: r.area, city: r.city }));
  }

  isServiceable(pincode: string): Promise<boolean> {
    return this.store.isActive(pincode.trim());
  }

  async assertServiceable(pincode: string): Promise<void> {
    const clean = pincode.trim();
    const ok = await this.store.isActive(clean);
    if (!ok) {
      throw new AppError(
        422,
        'PINCODE_NOT_SERVICEABLE',
        `Sorry, delivery is currently available only within Bathinda district (pincode ${clean} is not serviceable).`
      );
    }
  }

  listAdmin(query: AdminPincodeListQuery): Promise<{ items: ServiceablePincode[]; total: number }> {
    const pg = buildPagination(query.page, query.limit);
    return this.store.listAdmin({
      active: query.active,
      query: query.query,
      skip: pg.skip,
      take: pg.limit,
    });
  }

  async create(actorId: string, input: CreatePincodeInput): Promise<ServiceablePincode> {
    const existing = await this.store.findByPincode(input.pincode);
    if (existing) {
      throw new AppError(409, 'CONFLICT', `Pincode ${input.pincode} already exists`);
    }
    const created = await this.store.create(input);
    await this.auditLogger?.log({
      actorId,
      action: 'PINCODE_CREATED',
      entity: 'serviceable_pincode',
      entityId: created.pincode,
      before: null,
      after: { pincode: created.pincode, area: created.area, city: created.city, active: created.active },
    });
    return created;
  }

  async update(
    actorId: string,
    pincode: string,
    input: UpdatePincodeInput
  ): Promise<ServiceablePincode> {
    const existing = await this.store.findByPincode(pincode);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Pincode ${pincode} not found`);
    }
    const updated = await this.store.update(pincode, input);
    await this.auditLogger?.log({
      actorId,
      action: 'PINCODE_UPDATED',
      entity: 'serviceable_pincode',
      entityId: updated.pincode,
      before: { area: existing.area, city: existing.city, active: existing.active },
      after: { area: updated.area, city: updated.city, active: updated.active },
    });
    return updated;
  }
}
