import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import type { StaffRecord, StaffStore } from '../../repositories/StaffRepository';
import { StaffService } from '../../services/staffService';

function createHarness() {
  const adminId = randomUUID();
  const rows: StaffRecord[] = [
    {
      id: adminId,
      name: 'Root Admin',
      email: 'admin@v.test',
      role: 'admin',
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  const revokedFor: string[] = [];

  const store: StaffStore = {
    listStaff: vi.fn(async (skip, take) => ({
      items: rows.slice(skip, skip + take),
      total: rows.length,
    })),
    findByEmail: vi.fn(async (email) => {
      const m = rows.find((r) => r.email === email);
      return m ? { id: m.id, email: m.email } : null;
    }),
    findStaffById: vi.fn(async (id) => rows.find((r) => r.id === id) ?? null),
    createStaff: vi.fn(async (input) => {
      const r: StaffRecord = {
        id: randomUUID(),
        name: input.name,
        email: input.email,
        role: input.role,
        active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      rows.push(r);
      return r;
    }),
    updateStaffAndRevokeSessions: vi.fn(async (input) => {
      const r = rows.find((x) => x.id === input.id)!;
      if (input.name !== undefined) r.name = input.name;
      if (input.role !== undefined) r.role = input.role;
      if (input.active !== undefined) r.active = input.active;
      if (input.revokeSessions) revokedFor.push(r.id);
      return r;
    }),
  };

  const emailSender = { sendPasswordReset: vi.fn(async () => undefined) };
  const auditLogger = { log: vi.fn(async () => undefined) };
  const service = new StaffService(
    store,
    emailSender,
    { webAppUrl: 'https://admin.v.test', passwordResetTtlMs: 30 * 60 * 1000 },
    auditLogger
  );

  return { adminId, rows, revokedFor, store, emailSender, auditLogger, service };
}

describe('StaffService', () => {
  it('invites staff via email reset link, blocks duplicates, and audits without passwordHash', async () => {
    const h = createHarness();
    const invited = await h.service.inviteStaff(h.adminId, {
      name: 'New Staff',
      email: 'STAFF@v.test',
      role: 'staff',
    });

    expect(invited.email).toBe('staff@v.test');
    expect(invited.role).toBe('staff');
    expect('passwordHash' in invited).toBe(false);
    expect(h.emailSender.sendPasswordReset).toHaveBeenCalledOnce();
    expect(h.auditLogger.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'STAFF_INVITED', entity: 'user', entityId: invited.id })
    );

    await expect(
      h.service.inviteStaff(h.adminId, { name: 'Dup', email: 'staff@v.test', role: 'staff' })
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
  });

  it('blocks self-disable/self-demote, revokes sessions on disable/role change, and rejects unknown IDs', async () => {
    const h = createHarness();

    await expect(
      h.service.updateStaff(h.adminId, h.adminId, { active: false })
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
    await expect(
      h.service.updateStaff(h.adminId, h.adminId, { role: 'staff' })
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });

    await expect(
      h.service.updateStaff(h.adminId, randomUUID(), { active: false })
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

    const created = await h.service.inviteStaff(h.adminId, {
      name: 'Ops',
      email: 'ops@v.test',
      role: 'staff',
    });

    const disabled = await h.service.updateStaff(h.adminId, created.id, { active: false });
    expect(disabled.active).toBe(false);
    expect(h.revokedFor).toContain(created.id);
    expect(h.auditLogger.log).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'STAFF_UPDATED',
        after: expect.objectContaining({ active: false, sessionsRevoked: true }),
      })
    );
  });
});
