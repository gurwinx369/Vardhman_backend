import type { StaffRecord, StaffStore } from '../repositories/StaffRepository';
import type { EmailSender } from './senders';
import type { AuditLogger } from './auditService';
import type {
  CreateStaffInput,
  StaffListQuery,
  UpdateStaffInput,
} from '../validators/staff.schema';
import { AppError } from '../utils/AppError';
import { buildPagination } from '../utils/pagination';
import { generateOpaqueToken, hashPassword, hashToken } from '../utils/crypto';

export interface StaffDto {
  id: string;
  name: string;
  email: string | null;
  role: string;
  active: boolean;
  createdAt: string;
}

function toStaffDto(user: StaffRecord): StaffDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt.toISOString(),
  };
}

export interface StaffServiceOptions {
  webAppUrl: string;
  passwordResetTtlMs: number;
}

export class StaffService {
  constructor(
    private readonly store: StaffStore,
    private readonly emailSender: EmailSender,
    private readonly options: StaffServiceOptions,
    private readonly auditLogger?: AuditLogger
  ) {}

  async listStaff(query: StaffListQuery): Promise<{ items: StaffDto[]; total: number }> {
    const pg = buildPagination(query.page, query.limit);
    const { items, total } = await this.store.listStaff(pg.skip, pg.limit);
    return { items: items.map(toStaffDto), total };
  }

  async inviteStaff(actorId: string, input: CreateStaffInput): Promise<StaffDto> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await this.store.findByEmail(normalizedEmail);
    if (existing) {
      throw new AppError(400, 'VALIDATION_ERROR', 'A user with this email already exists');
    }

    const usesInviteLink = !input.password;
    const rawPassword = input.password ?? generateOpaqueToken(32);
    const passwordHash = await hashPassword(rawPassword);

    let resetTokenRaw: string | undefined;
    let resetTokenHash: string | undefined;
    let resetExpiresAt: Date | undefined;
    if (usesInviteLink) {
      resetTokenRaw = generateOpaqueToken(32);
      resetTokenHash = hashToken(resetTokenRaw);
      resetExpiresAt = new Date(Date.now() + this.options.passwordResetTtlMs);
    }

    const created = await this.store.createStaff({
      name: input.name,
      email: normalizedEmail,
      role: input.role,
      passwordHash,
      resetTokenHash,
      resetExpiresAt,
    });

    if (resetTokenRaw && this.options.webAppUrl) {
      const resetUrl = `${this.options.webAppUrl}/reset-password?token=${encodeURIComponent(resetTokenRaw)}`;
      await this.emailSender.sendPasswordReset(normalizedEmail, resetUrl);
    }

    await this.auditLogger?.log({
      actorId,
      action: 'STAFF_INVITED',
      entity: 'user',
      entityId: created.id,
      before: null,
      after: { name: created.name, email: created.email, role: created.role, active: created.active },
    });

    return toStaffDto(created);
  }

  async updateStaff(
    actorId: string,
    staffId: string,
    input: UpdateStaffInput
  ): Promise<StaffDto> {
    const existing = await this.store.findStaffById(staffId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Staff member not found');
    }

    // Self-lockout guards: an admin cannot disable themselves or demote themselves
    if (actorId === staffId) {
      if (input.active === false) {
        throw new AppError(400, 'VALIDATION_ERROR', 'You cannot disable your own admin account');
      }
      if (input.role && input.role !== 'admin') {
        throw new AppError(400, 'VALIDATION_ERROR', 'You cannot demote your own admin account');
      }
    }

    const revokeSessions =
      input.active === false || (input.role !== undefined && input.role !== existing.role);

    const updated = await this.store.updateStaffAndRevokeSessions({
      id: staffId,
      name: input.name,
      role: input.role,
      active: input.active,
      revokeSessions,
    });

    await this.auditLogger?.log({
      actorId,
      action: 'STAFF_UPDATED',
      entity: 'user',
      entityId: updated.id,
      before: { name: existing.name, role: existing.role, active: existing.active },
      after: { name: updated.name, role: updated.role, active: updated.active, sessionsRevoked: revokeSessions },
    });

    return toStaffDto(updated);
  }
}
