import type { AuditLog, Prisma, PrismaClient } from '@prisma/client';

export interface CreateAuditLogInput {
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string;
  before?: Prisma.InputJsonValue | null;
  after?: Prisma.InputJsonValue | null;
}

export interface AuditStore {
  record(input: CreateAuditLogInput): Promise<AuditLog>;
}

/**
 * Append-only audit log repository (no update/delete methods exposed).
 */
export class AuditRepository implements AuditStore {
  constructor(private readonly prisma: PrismaClient) {}

  record(input: CreateAuditLogInput): Promise<AuditLog> {
    return this.prisma.auditLog.create({
      data: {
        actorId: input.actorId,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId,
        before: input.before ?? undefined,
        after: input.after ?? undefined,
      },
    });
  }
}
