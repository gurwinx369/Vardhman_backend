import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import type { School } from '@prisma/client';
import type { SchoolStore } from '../../repositories/SchoolRepository';
import { SchoolService } from '../../services/schoolService';

function createHarness() {
  const rows: School[] = [];
  const store: SchoolStore = {
    async list(filter) {
      let out = rows.filter((s) => !s.deletedAt);
      if (filter.publicOnly) out = out.filter((s) => s.showInCustomerApp);
      else if (filter.visible !== undefined) out = out.filter((s) => s.showInCustomerApp === filter.visible);
      if (filter.board) out = out.filter((s) => s.board === filter.board);
      if (filter.type) out = out.filter((s) => s.type?.toLowerCase() === filter.type!.toLowerCase());
      if (filter.query) {
        const q = filter.query.toLowerCase();
        out = out.filter((s) => s.name.toLowerCase().includes(q) || s.shortName.toLowerCase().includes(q));
      }
      return { items: out.slice(filter.skip, filter.skip + filter.take), total: out.length };
    },
    async findVisibleBySlug(slug) {
      return rows.find((s) => s.slug === slug && s.showInCustomerApp && !s.deletedAt) ?? null;
    },
    async findActiveById(id) {
      return rows.find((s) => s.id === id && !s.deletedAt) ?? null;
    },
    async findBySlugIncludingDeleted(slug) {
      return rows.find((s) => s.slug === slug) ?? null;
    },
    async create(data) {
      const now = new Date();
      const s: School = {
        id: randomUUID(),
        slug: data.slug,
        name: data.name,
        shortName: data.shortName,
        board: data.board,
        affiliationCode: data.affiliationCode ?? null,
        type: data.type ?? null,
        address: data.address ?? null,
        location: data.location ?? null,
        logoUrl: data.logoUrl ?? null,
        uniformColors: data.uniformColors ?? [],
        classLevels: data.classLevels ?? [],
        showInCustomerApp: data.showInCustomerApp ?? true,
        deliveryDays: data.deliveryDays ?? null,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      rows.push(s);
      return s;
    },
    async update(id, data) {
      const s = rows.find((r) => r.id === id)!;
      Object.assign(s, data, { updatedAt: new Date() });
      return s;
    },
    async softDelete(id) {
      const s = rows.find((r) => r.id === id)!;
      s.deletedAt = new Date();
    },
  };

  const assetAttacher = { markAttached: vi.fn(async () => undefined) };
  const service = new SchoolService(store, assetAttacher);
  return { rows, service, assetAttacher };
}

describe('SchoolService', () => {
  it('auto-generates unique slug and shortName and attaches logoUrl', async () => {
    const h = createHarness();
    const s1 = await h.service.create({
      name: 'Greenfield Public School',
      board: 'CBSE',
      logoUrl: 'https://cdn.test/schools/logo1.png',
      classLevels: ['N', 'LKG', '1'],
    });
    const s2 = await h.service.create({
      name: 'Greenfield Public School',
      board: 'CBSE',
    });

    expect(s1.slug).toBe('greenfield-public-school');
    expect(s1.shortName).toBe('Greenfield');
    expect(s1.productCount).toBe(0);
    expect(s2.slug).toBe('greenfield-public-school-2');
    expect(h.assetAttacher.markAttached).toHaveBeenCalledWith('https://cdn.test/schools/logo1.png');
  });

  it('hides invisible and soft-deleted schools from public routes', async () => {
    const h = createHarness();
    const hidden = await h.service.create({
      name: 'Hidden Academy',
      board: 'ICSE',
      showInCustomerApp: false,
    });
    const deleted = await h.service.create({
      name: 'Old School',
      board: 'STATE',
    });
    await h.service.remove(deleted.id);

    const pubList = await h.service.listPublic({ page: 1, limit: 20 });
    expect(pubList.items).toHaveLength(0);
    expect(pubList.total).toBe(0);

    await expect(h.service.getPublicBySlug(hidden.slug)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.getAdminById(deleted.id)).rejects.toMatchObject({ statusCode: 404 });

    const adminList = await h.service.listAdmin({ page: 1, limit: 20 });
    expect(adminList.items.map((s) => s.id)).toEqual([hidden.id]);
  });

  it('patches only provided fields without wiping existing values', async () => {
    const h = createHarness();
    const created = await h.service.create({
      name: 'DAV Senior Secondary School',
      board: 'CBSE',
      address: 'Sector 14',
      logoUrl: 'https://cdn.test/schools/dav.png',
    });

    const updated = await h.service.update(created.id, { showInCustomerApp: false });
    expect(updated.showInCustomerApp).toBe(false);
    expect(updated.name).toBe('DAV Senior Secondary School');
    expect(updated.address).toBe('Sector 14');
    expect(updated.logoUrl).toBe('https://cdn.test/schools/dav.png');
  });
});
