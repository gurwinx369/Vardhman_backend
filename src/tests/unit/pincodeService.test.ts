import { describe, expect, it, vi } from 'vitest';
import type { ServiceablePincode } from '@prisma/client';
import type { PincodeStore } from '../../repositories/PincodeRepository';
import { PincodeService } from '../../services/pincodeService';

function createHarness() {
  const rows: ServiceablePincode[] = [
    { pincode: '151001', area: 'Bathinda HO', city: 'Bathinda', active: true, createdAt: new Date(), updatedAt: new Date() },
    { pincode: '151302', area: 'Talwandi Sabo', city: 'Bathinda', active: true, createdAt: new Date(), updatedAt: new Date() },
    { pincode: '151005', area: 'Thermal Colony', city: 'Bathinda', active: false, createdAt: new Date(), updatedAt: new Date() },
  ];

  const store: PincodeStore = {
    listActive: vi.fn(async () => rows.filter((r) => r.active)),
    isActive: vi.fn(async (pincode) => rows.some((r) => r.pincode === pincode && r.active)),
    findByPincode: vi.fn(async (pincode) => rows.find((r) => r.pincode === pincode) ?? null),
    listAdmin: vi.fn(async ({ active, query, skip, take }) => {
      let filtered = rows;
      if (active !== undefined) filtered = filtered.filter((r) => r.active === active);
      if (query) {
        const q = query.toLowerCase();
        filtered = filtered.filter(
          (r) => r.pincode.includes(q) || r.area.toLowerCase().includes(q)
        );
      }
      return { items: filtered.slice(skip, skip + take), total: filtered.length };
    }),
    create: vi.fn(async (input) => {
      const row: ServiceablePincode = {
        pincode: input.pincode,
        area: input.area,
        city: input.city,
        active: input.active,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      rows.push(row);
      return row;
    }),
    update: vi.fn(async (pincode, input) => {
      const row = rows.find((r) => r.pincode === pincode)!;
      if (input.area !== undefined) row.area = input.area;
      if (input.city !== undefined) row.city = input.city;
      if (input.active !== undefined) row.active = input.active;
      row.updatedAt = new Date();
      return row;
    }),
  };

  const auditLogger = { log: vi.fn(async () => undefined) };
  const service = new PincodeService(store, auditLogger);

  return { rows, store, auditLogger, service };
}

describe('PincodeService', () => {
  it('returns only active pincodes in public listing and checks serviceability', async () => {
    const h = createHarness();

    const pub = await h.service.listPublic();
    expect(pub).toEqual([
      { pincode: '151001', area: 'Bathinda HO', city: 'Bathinda' },
      { pincode: '151302', area: 'Talwandi Sabo', city: 'Bathinda' },
    ]);

    expect(await h.service.isServiceable('151001')).toBe(true);
    expect(await h.service.isServiceable('151005')).toBe(false);
    expect(await h.service.isServiceable('110001')).toBe(false);

    await expect(h.service.assertServiceable('151302')).resolves.toBeUndefined();
    await expect(h.service.assertServiceable('110001')).rejects.toMatchObject({
      statusCode: 422,
      code: 'PINCODE_NOT_SERVICEABLE',
    });
    await expect(h.service.assertServiceable('151005')).rejects.toMatchObject({
      statusCode: 422,
      code: 'PINCODE_NOT_SERVICEABLE',
    });
  });

  it('creates and toggles pincodes with duplicate/not-found guards and audit logs', async () => {
    const h = createHarness();

    const created = await h.service.create('actor-1', {
      pincode: '151101',
      area: 'Bhucho Mandi',
      city: 'Bathinda',
      active: true,
    });
    expect(created.pincode).toBe('151101');
    expect(h.auditLogger.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'actor-1',
        action: 'PINCODE_CREATED',
        entity: 'serviceable_pincode',
        entityId: '151101',
      })
    );

    await expect(
      h.service.create('actor-1', {
        pincode: '151101',
        area: 'Dup',
        city: 'Bathinda',
        active: true,
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });

    await expect(
      h.service.update('actor-1', '151999', { active: false })
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

    const updated = await h.service.update('actor-1', '151101', { active: false });
    expect(updated.active).toBe(false);
    expect(h.auditLogger.log).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actorId: 'actor-1',
        action: 'PINCODE_UPDATED',
        entity: 'serviceable_pincode',
        entityId: '151101',
      })
    );
  });
});
