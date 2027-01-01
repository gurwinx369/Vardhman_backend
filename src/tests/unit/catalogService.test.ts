import { randomUUID } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Category, ProductImage, ProductVariant, School } from '@prisma/client';
import type { CatalogStore, ProductCreateData, ProductUpdateData } from '../../repositories/CatalogRepository';
import type { ProductWithRelations } from '../../services/productFormatters';
import { CatalogService } from '../../services/catalogService';
import { paiseToRupees, rupeesToPaise } from '../../utils/money';

function createHarness() {
  const categories: Category[] = [
    { id: randomUUID(), slug: 'shirts', label: 'Shirts', sortOrder: 1, createdAt: new Date(), updatedAt: new Date() },
    { id: randomUUID(), slug: 'trousers', label: 'Trousers', sortOrder: 2, createdAt: new Date(), updatedAt: new Date() },
  ];
  const schools: School[] = [
    {
      id: randomUUID(), slug: 'greenfield', name: 'Greenfield Public School', shortName: 'Greenfield',
      board: 'CBSE', affiliationCode: null, type: null, address: null, location: null, logoUrl: null,
      uniformColors: [], classLevels: ['1', '2', '3'], showInCustomerApp: true, deliveryDays: null,
      deletedAt: null, createdAt: new Date(), updatedAt: new Date(),
    },
    {
      id: randomUUID(), slug: 'hidden-school', name: 'Hidden School', shortName: 'Hidden',
      board: 'ICSE', affiliationCode: null, type: null, address: null, location: null, logoUrl: null,
      uniformColors: [], classLevels: ['1'], showInCustomerApp: false, deliveryDays: null,
      deletedAt: null, createdAt: new Date(), updatedAt: new Date(),
    },
  ];
  const products: ProductWithRelations[] = [];

  const isPublic = (p: ProductWithRelations) =>
    !p.draft && !p.deletedAt && (!p.school || (p.school.showInCustomerApp && !p.school.deletedAt));

  const store: CatalogStore = {
    async listCategoriesWithMinPrice() {
      return categories.map((c) => {
        const pubProducts = products.filter((p) => p.categoryId === c.id && isPublic(p));
        const prices = pubProducts.flatMap((p) => p.variants.map((v) => v.price));
        const firstImg = pubProducts.flatMap((p) => p.images)[0]?.url ?? null;
        return {
          ...c,
          minPricePaise: prices.length ? Math.min(...prices) : null,
          productCount: pubProducts.length,
          imageUrl: firstImg,
        };
      });
    },
    async listCategories() { return [...categories]; },
    async findCategoryBySlug(slug) { return categories.find((c) => c.slug === slug) ?? null; },
    async findCategoryById(id) { return categories.find((c) => c.id === id) ?? null; },
    async createCategory(d) {
      const c: Category = { id: randomUUID(), ...d, createdAt: new Date(), updatedAt: new Date() };
      categories.push(c);
      return c;
    },
    async updateCategory(id, d) {
      const c = categories.find((x) => x.id === id)!;
      Object.assign(c, d);
      return c;
    },
    async findSchoolById(id) { return schools.find((s) => s.id === id && !s.deletedAt) ?? null; },
    async listPublicProducts(f) {
      let out = products.filter(isPublic);
      if (f.categorySlug) out = out.filter((p) => p.category.slug === f.categorySlug);
      if (f.schoolSlugOrId) out = out.filter((p) => p.schoolId === f.schoolSlugOrId || p.school?.slug === f.schoolSlugOrId);
      if (f.classLevels?.length) out = out.filter((p) => p.classLevels.some((c) => f.classLevels!.includes(c)));
      if (f.query) out = out.filter((p) => p.name.toLowerCase().includes(f.query!.toLowerCase()));
      return { items: out.slice(f.skip, f.skip + f.take), total: out.length };
    },
    async listRecommendedProducts(limit) { return products.filter(isPublic).slice(0, limit); },
    async findPublicProductById(id) { return products.find((p) => p.id === id && isPublic(p)) ?? null; },
    async listAdminProducts(f) {
      let out = products.filter((p) => !p.deletedAt);
      if (f.draft !== undefined) out = out.filter((p) => p.draft === f.draft);
      if (f.schoolId) out = out.filter((p) => p.schoolId === f.schoolId);
      if (f.categorySlug) out = out.filter((p) => p.category.slug === f.categorySlug);
      return { items: out.slice(f.skip, f.skip + f.take), total: out.length };
    },
    async findAdminProductById(id) { return products.find((p) => p.id === id && !p.deletedAt) ?? null; },
    async createProduct(d: ProductCreateData) {
      const id = randomUUID();
      const cat = categories.find((c) => c.id === d.categoryId)!;
      const sch = d.schoolId ? schools.find((s) => s.id === d.schoolId) ?? null : null;
      const variants: ProductVariant[] = d.variants.map((v) => ({
        id: randomUUID(), productId: id, ...v, reserved: 0, createdAt: new Date(), updatedAt: new Date(),
      }));
      const images: ProductImage[] = d.photos.map((url, idx) => ({
        id: randomUUID(), productId: id, url, sortOrder: idx,
      }));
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
    async updateProduct(id: string, d: ProductUpdateData) {
      const p = products.find((x) => x.id === id)!;
      const { photos, variants, ...scalar } = d;
      Object.assign(p, scalar);
      if (photos !== undefined) {
        p.images = photos.map((url, idx) => ({ id: randomUUID(), productId: id, url, sortOrder: idx }));
      }
      if (variants !== undefined) {
        p.variants = variants.map((v) => ({
          id: v.id ?? randomUUID(), productId: id, size: v.size, sizeSortOrder: v.sizeSortOrder,
          color: v.color, sku: v.sku, price: v.price, mrp: v.mrp, stock: v.stock, reserved: 0,
          lowStockThreshold: v.lowStockThreshold, createdAt: new Date(), updatedAt: new Date(),
        }));
      }
      return p;
    },
    async softDeleteProduct(id) { products.find((x) => x.id === id)!.deletedAt = new Date(); },
    async skuExists(sku) { return products.some((p) => p.variants.some((v) => v.sku === sku)); },
  };

  const assetAttacher = { markAttached: vi.fn(async () => undefined) };
  const cacheRevalidator = { revalidate: vi.fn(async () => undefined) };
  const service = new CatalogService(store, assetAttacher, cacheRevalidator);
  return { schools, products, service, assetAttacher, cacheRevalidator };
}

describe('CatalogService & money helpers', () => {
  it('converts rupees <-> integer paise accurately', () => {
    expect(rupeesToPaise(449)).toBe(44900);
    expect(rupeesToPaise(449.5)).toBe(44950);
    expect(paiseToRupees(44950)).toBe(449.5);
  });

  it('stores integer paise in DB, generates server SKU, attaches photos, and refreshes cache', async () => {
    const h = createHarness();
    const created = await h.service.createProduct({
      name: 'White Half Sleeve Shirt',
      schoolId: h.schools[0].id,
      category: 'shirts',
      gender: 'Boys',
      classLevels: ['3', '4'],
      draft: false,
      inSet: true,
      photos: ['https://cdn.test/products/shirt.jpg'],
      variants: [
        { size: '22', sizeSortOrder: 1, color: 'White', price: 449, mrp: 520, stock: 34, lowStockThreshold: 5 },
        { size: '24', sizeSortOrder: 2, color: 'White', price: 479, mrp: 550, stock: 18, lowStockThreshold: 5 },
      ],
    });

    expect(created.sku).toMatch(/^VSU-GREE-SHIR-22-[0-9A-F]{4}$/);
    expect(created.price).toBe(449);
    expect(created.stock).toBe(52);
    expect(created.sizes[0]).toMatchObject({ size: '22', stock: 34, price: 449, mrp: 520 }); // string size + per-variant prices
    expect(created.sizes[1]).toMatchObject({ size: '24', stock: 18, price: 479, mrp: 550 });
    expect(h.products[0].variants[0].price).toBe(44900); // paise in DB
    expect(h.assetAttacher.markAttached).toHaveBeenCalledWith('https://cdn.test/products/shirt.jpg');
    expect(h.cacheRevalidator.revalidate).toHaveBeenCalled();

    const cats = await h.service.listPublicCategories();
    expect(cats.find((c) => c.slug === 'shirts')).toMatchObject({
      minPrice: 449,
      productCount: 1,
      image: 'https://cdn.test/products/shirt.jpg',
    });
    expect(cats.find((c) => c.slug === 'trousers')).toMatchObject({
      minPrice: null,
      productCount: 0,
      image: null,
    });
  });

  it('hides draft products and products under hidden schools from public routes', async () => {
    const h = createHarness();
    const draft = await h.service.createProduct({
      name: 'Draft Blazer',
      schoolId: h.schools[0].id,
      category: 'shirts',
      gender: 'Unisex',
      draft: true,
      inSet: false,
      variants: [{ size: '30', sizeSortOrder: 1, color: 'Navy', price: 900, mrp: 1000, stock: 5, lowStockThreshold: 5 }],
    });
    const underHidden = await h.service.createProduct({
      name: 'Hidden School Shirt',
      schoolId: h.schools[1].id,
      category: 'shirts',
      gender: 'Unisex',
      draft: false,
      inSet: false,
      variants: [{ size: '28', sizeSortOrder: 1, color: 'White', price: 400, mrp: 450, stock: 10, lowStockThreshold: 5 }],
    });

    expect((await h.service.listPublicProducts({ page: 1, limit: 20 })).total).toBe(0);
    const cats = await h.service.listPublicCategories();
    expect(cats.find((c) => c.slug === 'shirts')).toMatchObject({
      minPrice: null,
      productCount: 0,
      image: null,
    });
    await expect(h.service.getPublicProductById(draft.id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.service.getPublicProductById(underHidden.id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await h.service.listAdminProducts({ page: 1, limit: 20 })).total).toBe(2);
  });
});
