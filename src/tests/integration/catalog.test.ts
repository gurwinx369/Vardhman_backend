import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Category, ProductImage, ProductVariant, School, User } from '@prisma/client';
import { createApp } from '../../app';
import { loadConfig } from '../../config/unifiedConfig';
import { HealthService } from '../../services/healthService';
import { HealthController } from '../../controllers/HealthController';
import { CatalogService } from '../../services/catalogService';
import { CatalogController } from '../../controllers/CatalogController';
import { createAuthMiddleware } from '../../middleware/authMiddleware';
import { signAccessToken } from '../../utils/jwt';
import type { CatalogStore, ProductCreateData, ProductUpdateData } from '../../repositories/CatalogRepository';
import type { ProductWithRelations } from '../../services/productFormatters';

function makeCatalogApp() {
  const secret = 'a'.repeat(40);
  const users: Record<'customer' | 'staff' | 'admin', User> = {
    customer: {
      id: randomUUID(), name: 'Cust', username: null, googleSub: null, emailVerifiedAt: null, phone: '+919876543210', email: null,
      role: 'customer', passwordHash: null, active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    staff: {
      id: randomUUID(), name: 'Staff', username: null, googleSub: null, emailVerifiedAt: null, phone: null, email: 'staff@v.test',
      role: 'staff', passwordHash: 'h', active: true, createdAt: new Date(), updatedAt: new Date(),
    },
    admin: {
      id: randomUUID(), name: 'Admin', username: null, googleSub: null, emailVerifiedAt: null, phone: null, email: 'admin@v.test',
      role: 'admin', passwordHash: 'h', active: true, createdAt: new Date(), updatedAt: new Date(),
    },
  };

  const categories: Category[] = [
    { id: randomUUID(), slug: 'shirts', label: 'Shirts', sortOrder: 1, createdAt: new Date(), updatedAt: new Date() },
  ];
  const schools: School[] = [
    {
      id: randomUUID(), slug: 'greenfield', name: 'Greenfield Public School', shortName: 'Greenfield',
      board: 'CBSE', affiliationCode: null, type: null, address: null, location: null, logoUrl: null,
      uniformColors: [], classLevels: ['1', '2', '3'], showInCustomerApp: true, deliveryDays: null,
      deletedAt: null, createdAt: new Date(), updatedAt: new Date(),
    },
  ];
  const products: ProductWithRelations[] = [];
  const isPub = (p: ProductWithRelations) =>
    !p.draft && !p.deletedAt && (!p.school || (p.school.showInCustomerApp && !p.school.deletedAt));

  const store: CatalogStore = {
    listCategoriesWithMinPrice: async () =>
      categories.map((c) => {
        const pub = products.filter((p) => p.categoryId === c.id && isPub(p));
        const prices = pub.flatMap((p) => p.variants.map((v) => v.price));
        const firstImg = pub.flatMap((p) => p.images)[0]?.url ?? null;
        return {
          ...c,
          minPricePaise: prices.length ? Math.min(...prices) : null,
          productCount: pub.length,
          imageUrl: firstImg,
        };
      }),
    listCategories: async () => [...categories],
    findCategoryBySlug: async (slug) => categories.find((c) => c.slug === slug) ?? null,
    findCategoryById: async (id) => categories.find((c) => c.id === id) ?? null,
    createCategory: async (d) => {
      const c: Category = { id: randomUUID(), ...d, createdAt: new Date(), updatedAt: new Date() };
      categories.push(c);
      return c;
    },
    updateCategory: async (id, d) => {
      const c = categories.find((x) => x.id === id)!;
      Object.assign(c, d);
      return c;
    },
    findSchoolById: async (id) => schools.find((s) => s.id === id && !s.deletedAt) ?? null,
    listPublicProducts: async (f) => {
      let out = products.filter(isPub);
      if (f.categorySlug) out = out.filter((p) => p.category.slug === f.categorySlug);
      if (f.classLevels?.length) out = out.filter((p) => p.classLevels.some((c) => f.classLevels!.includes(c)));
      if (f.schoolSlugOrId) out = out.filter((p) => p.schoolId === f.schoolSlugOrId || p.school?.slug === f.schoolSlugOrId);
      return { items: out.slice(f.skip, f.skip + f.take), total: out.length };
    },
    listRecommendedProducts: async (limit) => products.filter(isPub).slice(0, limit),
    findPublicProductById: async (id) => products.find((p) => p.id === id && isPub(p)) ?? null,
    listAdminProducts: async (f) => {
      let out = products.filter((p) => !p.deletedAt);
      if (f.draft !== undefined) out = out.filter((p) => p.draft === f.draft);
      return { items: out.slice(f.skip, f.skip + f.take), total: out.length };
    },
    findAdminProductById: async (id) => products.find((p) => p.id === id && !p.deletedAt) ?? null,
    createProduct: async (d: ProductCreateData) => {
      const id = randomUUID();
      const cat = categories.find((c) => c.id === d.categoryId)!;
      const sch = d.schoolId ? schools.find((s) => s.id === d.schoolId) ?? null : null;
      const variants: ProductVariant[] = d.variants.map((v) => ({
        id: randomUUID(), productId: id, ...v, reserved: 0, createdAt: new Date(), updatedAt: new Date(),
      }));
      const images: ProductImage[] = d.photos.map((url, idx) => ({ id: randomUUID(), productId: id, url, sortOrder: idx }));
      const p: ProductWithRelations = {
        id, schoolId: d.schoolId, categoryId: d.categoryId, name: d.name, shortName: d.shortName,
        description: d.description, fabric: d.fabric, care: d.care, specs: d.specs as object,
        features: d.features, gender: d.gender, classLevels: d.classLevels, draft: d.draft,
        inSet: d.inSet, deletedAt: null, createdAt: new Date(), updatedAt: new Date(),
        school: sch, category: cat, variants, images,
      };
      products.push(p);
      return p;
    },
    updateProduct: async (id: string, d: ProductUpdateData) => {
      const p = products.find((x) => x.id === id)!;
      Object.assign(p, d);
      return p;
    },
    softDeleteProduct: async (id) => { products.find((x) => x.id === id)!.deletedAt = new Date(); },
    skuExists: async (sku) => products.some((p) => p.variants.some((v) => v.sku === sku)),
  };

  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/vardhman',
    CORS_ORIGINS: 'https://shop.vardhman.test',
    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    OTP_HASH_SECRET: 'c'.repeat(40),
  });

  const authMiddleware = createAuthMiddleware(secret, {
    findActiveById: async (id) => Object.values(users).find((u) => u.id === id) ?? null,
  });
  const catalogController = new CatalogController(new CatalogService(store));
  const healthController = new HealthController(new HealthService({ ping: vi.fn().mockResolvedValue(true) }));

  const app = createApp(config, { healthController, authMiddleware, catalogController });
  const tokenFor = (role: 'customer' | 'staff' | 'admin') =>
    signAccessToken(users[role].id, role, secret, 900);

  return { app, schools, tokenFor };
}

describe('Module 5 Catalog HTTP integration', () => {
  it('enforces RBAC on admin products and categories', async () => {
    const { app, tokenFor } = makeCatalogApp();
    expect((await request(app).get('/api/v1/admin/products')).status).toBe(401);
    expect(
      (await request(app).get('/api/v1/admin/products').set('Authorization', `Bearer ${tokenFor('customer')}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/admin/categories').set('Authorization', `Bearer ${tokenFor('staff')}`)).status
    ).toBe(200);
  });

  it('serves /products/recommended before /:id and returns exact Website vs Admin shapes', async () => {
    const { app, schools, tokenFor } = makeCatalogApp();
    const auth = `Bearer ${tokenFor('admin')}`;

    const createRes = await request(app)
      .post('/api/v1/admin/products')
      .set('Authorization', auth)
      .send({
        name: 'White Half Sleeve Shirt',
        schoolId: schools[0].id,
        category: 'shirts',
        gender: 'Boys',
        classLevels: ['3', '4'],
        photos: ['https://cdn.test/products/shirt.jpg'],
        variants: [{ size: '22', color: 'White', price: 449, mrp: 520, stock: 34 }],
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.sizes[0]).toMatchObject({ size: '22', stock: 34, price: 449, mrp: 520 });
    expect(createRes.body.sizes[0].variantId).toBeTruthy();

    const rec = await request(app).get('/api/v1/products/recommended?limit=4');
    expect(rec.status).toBe(200);
    expect(Array.isArray(rec.body)).toBe(true);
    expect(rec.body).toHaveLength(1);
    expect(rec.body[0].variants[0].available).toBe(34);
    expect(rec.body[0].rating).toBeNull();

    const byStage = await request(app).get('/api/v1/products?stage=primary&school=greenfield');
    expect(byStage.status).toBe(200);
    expect(byStage.headers['x-total-count']).toBe('1');
    expect(byStage.body).toHaveLength(1);

    const cats = await request(app).get('/api/v1/categories');
    expect(cats.status).toBe(200);
    expect(cats.body[0]).toMatchObject({
      minPrice: 449,
      productCount: 1,
      image: 'https://cdn.test/products/shirt.jpg',
    });

    // Partial PATCH to draft hides it from public
    const patch = await request(app)
      .patch(`/api/v1/admin/products/${createRes.body.id}`)
      .set('Authorization', auth)
      .send({ draft: true });
    expect(patch.status).toBe(200);
    expect((await request(app).get(`/api/v1/products/${createRes.body.id}`)).status).toBe(404);
    expect((await request(app).delete(`/api/v1/admin/products/${createRes.body.id}`).set('Authorization', auth)).status).toBe(204);
  });

  it('rejects price > mrp, duplicate variants, and file:// photo URLs', async () => {
    const { app, tokenFor } = makeCatalogApp();
    const auth = `Bearer ${tokenFor('admin')}`;

    const bad = [
      {
        name: 'Bad Price', category: 'shirts',
        variants: [{ size: '22', color: 'White', price: 600, mrp: 500, stock: 10 }],
      },
      {
        name: 'Dup Size', category: 'shirts',
        variants: [
          { size: '22', color: 'White', price: 400, mrp: 500, stock: 5 },
          { size: '22', color: 'white', price: 400, mrp: 500, stock: 5 },
        ],
      },
      {
        name: 'Bad Photo', category: 'shirts', photos: ['file:///tmp/x.jpg'],
        variants: [{ size: '22', color: 'White', price: 400, mrp: 500, stock: 5 }],
      },
    ];

    for (const payload of bad) {
      const res = await request(app).post('/api/v1/admin/products').set('Authorization', auth).send(payload);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }
  });
});
