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
      username: 'rootadmin',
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
    findByUsername: vi.fn(async (username) => {
      const m = rows.find((r) => r.username === username);
      return m ? { id: m.id, username: m.username } : null;
    }),
    findStaffById: vi.fn(async (id) => rows.find((r) => r.id === id) ?? null),
    createStaff: vi.fn(async (input) => {
      const r: StaffRecord = {
        id: randomUUID(),
        name: input.name,
        username: input.username,
        email: input.email ?? null,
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
    resetPasswordAndRevokeSessions: vi.fn(async (id) => {
      const r = rows.find((x) => x.id === id)!;
      revokedFor.push(r.id);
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
      username: 'New_Staff',
      email: 'STAFF@v.test',
      role: 'staff',
    });

    expect(invited.username).toBe('new_staff');
    expect(invited.email).toBe('staff@v.test');
    expect(invited.role).toBe('staff');
    expect('passwordHash' in invited).toBe(false);
    expect(h.emailSender.sendPasswordReset).toHaveBeenCalledOnce();
    expect(h.auditLogger.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'STAFF_INVITED', entity: 'user', entityId: invited.id })
    );

    await expect(
      h.service.inviteStaff(h.adminId, {
        name: 'Dup User',
        username: 'new_staff',
        email: 'other@v.test',
        role: 'staff',
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });

    await expect(
      h.service.inviteStaff(h.adminId, {
        name: 'Dup Email',
        username: 'different_user',
        email: 'staff@v.test',
        role: 'staff',
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
  });

  it('creates username-only staff without email and resets password while revoking sessions', async () => {
    const h = createHarness();
    const created = await h.service.inviteStaff(h.adminId, {
      name: 'Counter Desk',
      username: 'counter1',
      password: 'TempPassword!123',
      role: 'staff',
    });

    expect(created.username).toBe('counter1');
    expect(created.email).toBeNull();
    expect(h.emailSender.sendPasswordReset).not.toHaveBeenCalled();

    const res = await h.service.resetStaffPassword(h.adminId, created.id, 'BrandNewPass!456');
    expect(res).toEqual({ reset: true });
    expect(h.store.resetPasswordAndRevokeSessions).toHaveBeenCalledOnce();
    expect(h.revokedFor).toContain(created.id);
    const lastAudit = h.auditLogger.log.mock.calls.at(-1)?.[0];
    expect(lastAudit).toMatchObject({
      action: 'STAFF_PASSWORD_RESET',
      entity: 'user',
      entityId: created.id,
      after: { username: 'counter1', sessionsRevoked: true },
    });
    expect(JSON.stringify(lastAudit)).not.toContain('BrandNewPass!456');

    await expect(
      h.service.resetStaffPassword(h.adminId, randomUUID(), 'BrandNewPass!456')
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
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
      username: 'ops_user',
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
