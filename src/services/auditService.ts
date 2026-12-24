import type { Prisma } from '@prisma/client';
import { Sentry } from '../instrument';
import type { AuditStore, CreateAuditLogInput } from '../repositories/AuditRepository';

export interface AuditLogger {
  log(input: CreateAuditLogInput): Promise<void>;
}

export class AuditService implements AuditLogger {
  constructor(private readonly store: AuditStore) {}

  /**
   * Best-effort immutable audit write; reports failures to Sentry without masking domain errors.
   */
  async log(input: {
    actorId: string | null;
    action: string;
    entity: string;
    entityId: string;
    before?: Prisma.InputJsonValue | null;
    after?: Prisma.InputJsonValue | null;
  }): Promise<void> {
    try {
      await this.store.record(input);
    } catch (err) {
      Sentry.captureException(err, {
        extra: { action: input.action, entity: input.entity, entityId: input.entityId },
      });
    }
  }
}
