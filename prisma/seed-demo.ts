/**
 * Idempotent demo product seed script (separate from prisma/seed.ts).
 *
 * - Seeds 1 demo school (edit DEMO_SCHOOL below to rename before publishing).
 * - Uploads the 9 real Vardhman product photos via POST /api/v1/admin/uploads/presign -> B2 PUT.
 * - Creates all 9 products with draft: true (hidden from public storefront until client approves).
 *
 * Usage:
 *   API_BASE_URL=https://vardhmanbackend-production.up.railway.app \
 *   DEMO_IMAGES_DIR=/path/to/upright-images \
 *   npx tsx prisma/seed-demo.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });

// Single source of truth for the demo school — change here if the client requests a different name.
const DEMO_SCHOOL = {
  name: 'Delhi Public School, Bathinda',
  shortName: 'DPS',
  board: 'CBSE' as const,
  location: 'Bathinda, Punjab',
  showInCustomerApp: true,
  classLevels: ['N', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'] as const,
};

interface DemoProductSpec {
  code: string;
  name: string;
  category: 'shirts' | 'trousers' | 'skirts' | 'blazers' | 'sweaters' | 'accessories' | 'footwear';
  size: string;
  classLevels: ReadonlyArray<(typeof DEMO_SCHOOL.classLevels)[number]>;
  priceRupees: number;
  stock: number;
  imageFile: string;
}

const DEMO_PRODUCTS: ReadonlyArray<DemoProductSpec> = [
  {
    code: '01',
    name: 'Zip Sweatshirt Jacket, Green',
    category: 'sweaters',
    size: '26',
    classLevels: ['1', '2', '3'],
    priceRupees: 750,
    stock: 10,
    imageFile: 'WhatsApp Image 2026-12-31 at 4.08.22 PM.jpeg',
  },
  {
    code: '02',
    name: 'Track Pant, Green',
    category: 'trousers',
    size: '26',
    classLevels: ['1', '2', '3'],
    priceRupees: 450,
    stock: 10,
    imageFile: 'WhatsApp Image 2026-12-31 at 4.08.22 PM (1).jpeg',
  },
  {
    code: '03',
    name: 'Full Sleeve Shirt, White',
    category: 'shirts',
    size: '17',
    classLevels: ['8', '9', '10'],
    priceRupees: 380,
    stock: 10,
    imageFile: 'WhatsApp Image 2026-12-31 at 4.08.24 PM (2).jpeg',
  },
  {
    code: '04',
    name: 'Sleeveless V-neck Sweater, Green',
    category: 'sweaters',
    size: '26',
    classLevels: ['3', '4', '5'],
    priceRupees: 520,
    stock: 10,
    imageFile: 'WhatsApp Image 2026-12-31 at 4.08.23 PM (3).jpeg',
  },
  {
    code: '05',
    name: 'School Blazer, Green',
    category: 'blazers',
    size: '24',
    classLevels: ['2', '3'],
    priceRupees: 1450,
    stock: 10,
    imageFile: 'WhatsApp Image 2026-12-31 at 4.08.24 PM (1).jpeg',
  },
  {
    code: '06',
    name: 'Checked Winter Jacket',
    category: 'sweaters',
    size: '22',
    classLevels: ['N', 'LKG', 'UKG'],
    priceRupees: 990,
    stock: 10,
    imageFile: 'WhatsApp Image 2026-12-31 at 4.08.23 PM (2).jpeg',
  },
  {
    code: '07',
    name: 'Elastic Waist Trouser, Grey',
    category: 'trousers',
    size: '24',
    classLevels: ['1', '2'],
    priceRupees: 480,
    stock: 10,
    imageFile: 'WhatsApp Image 2026-12-31 at 4.08.23 PM.jpeg',
  },
  {
    code: '08',
    name: 'Trouser, Grey',
    category: 'trousers',
    size: '38x32',
    classLevels: ['11', '12'],
    priceRupees: 680,
    stock: 10,
    imageFile: 'WhatsApp Image 2026-12-31 at 4.08.23 PM (1).jpeg',
  },
  {
    code: '09',
    name: 'Woollen Socks, Grey with Green Stripes',
    category: 'accessories',
    size: '4',
    classLevels: ['1', '2', '3'],
    priceRupees: 90,
    stock: 10,
    imageFile: 'WhatsApp Image 2026-12-31 at 4.08.24 PM.jpeg',
  },
];

const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;

function requireEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return val;
}

function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, '');
}

async function apiJson<T>(
  baseUrl: string,
  endpoint: string,
  init: RequestInit & { token?: string } = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (init.token) {
    headers.set('Authorization', `Bearer ${init.token}`);
  }

  const res = await fetch(`${baseUrl}${endpoint}`, { ...init, headers });
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }

  if (!res.ok) {
    throw new Error(`${init.method ?? 'GET'} ${endpoint} failed (${res.status}): ${JSON.stringify(json)}`);
  }

  return json as T;
}

interface LoginResponse {
  token: string;
  refreshToken?: string;
  user: { id: string; username: string; role: string };
}

interface SchoolDto {
  id: string;
  name: string;
  slug: string;
}

interface ProductDto {
  id: string;
  name: string;
  schoolId: string | null;
  draft: boolean;
}

interface PresignResponse {
  uploadUrl: string;
  fileUrl: string;
  headers: { 'Content-Type': string };
}

async function ensureDemoSchool(baseUrl: string, token: string): Promise<SchoolDto> {
  const q = encodeURIComponent(DEMO_SCHOOL.name);
  const existing = await apiJson<SchoolDto[]>(baseUrl, `/api/v1/admin/schools?query=${q}&limit=50`, {
    token,
  });
  const match = existing.find((s) => s.name.trim().toLowerCase() === DEMO_SCHOOL.name.trim().toLowerCase());
  if (match) {
    process.stdout.write(`School exists: ${match.name} (${match.id})\n`);
    return match;
  }

  const created = await apiJson<SchoolDto>(baseUrl, '/api/v1/admin/schools', {
    method: 'POST',
    token,
    body: JSON.stringify(DEMO_SCHOOL),
  });
  process.stdout.write(`Created school: ${created.name} (${created.id})\n`);
  return created;
}

async function uploadProductImage(
  baseUrl: string,
  token: string,
  imagesDir: string,
  imageFile: string
): Promise<string> {
  const fullPath = path.join(imagesDir, imageFile);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Demo image file not found: ${fullPath}`);
  }
  const bytes = fs.readFileSync(fullPath);
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PRODUCT_IMAGE_BYTES) {
    throw new Error(`Invalid image size for ${imageFile}: ${bytes.byteLength} bytes`);
  }

  const presign = await apiJson<PresignResponse>(baseUrl, '/api/v1/admin/uploads/presign', {
    method: 'POST',
    token,
    body: JSON.stringify({
      folder: 'products',
      contentType: 'image/jpeg',
      sizeBytes: bytes.byteLength,
    }),
  });

  const putRes = await fetch(presign.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': presign.headers['Content-Type'] || 'image/jpeg' },
    body: bytes,
  });
  if (!putRes.ok) {
    const errText = await putRes.text().catch(() => '');
    throw new Error(`Image PUT failed (${putRes.status}) for ${imageFile}: ${errText}`);
  }

  return presign.fileUrl;
}

async function main() {
  const baseUrl = normalizeBaseUrl(process.env.API_BASE_URL || 'http://localhost:4000');
  const imagesDir = process.env.DEMO_IMAGES_DIR?.trim()
    ? path.resolve(process.env.DEMO_IMAGES_DIR.trim())
    : path.resolve(__dirname, '../seed_data_demo/images_demo');
  const username = requireEnv('SEED_ADMIN_USERNAME');
  const password = requireEnv('SEED_ADMIN_PASSWORD');

  process.stdout.write(`Target API: ${baseUrl}\nImages dir: ${imagesDir}\n`);

  const login = await apiJson<LoginResponse>(baseUrl, '/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });

  let createdCount = 0;
  let skippedCount = 0;

  try {
    const school = await ensureDemoSchool(baseUrl, login.token);

    for (const item of DEMO_PRODUCTS) {
      const q = encodeURIComponent(item.name);
      const list = await apiJson<ProductDto[]>(
        baseUrl,
        `/api/v1/admin/products?query=${q}&schoolId=${encodeURIComponent(school.id)}&limit=50`,
        { token: login.token }
      );
      const existing = list.find(
        (p) =>
          p.name.trim().toLowerCase() === item.name.trim().toLowerCase() &&
          p.schoolId === school.id
      );

      if (existing) {
        process.stdout.write(`[${item.code}] SKIP (already exists): ${item.name} (${existing.id})\n`);
        skippedCount += 1;
        continue;
      }

      const fileUrl = await uploadProductImage(baseUrl, login.token, imagesDir, item.imageFile);
      const created = await apiJson<ProductDto>(baseUrl, '/api/v1/admin/products', {
        method: 'POST',
        token: login.token,
        body: JSON.stringify({
          name: item.name,
          schoolId: school.id,
          category: item.category,
          gender: 'Unisex',
          classLevels: [...item.classLevels],
          draft: true,
          inSet: false,
          photos: [fileUrl],
          variants: [
            {
              size: item.size,
              sizeSortOrder: 0,
              color: 'Default',
              price: item.priceRupees,
              mrp: item.priceRupees,
              stock: item.stock,
              lowStockThreshold: 5,
            },
          ],
        }),
      });

      process.stdout.write(
        `[${item.code}] CREATED (draft=${created.draft}): ${created.name} (${created.id})\n`
      );
      createdCount += 1;
    }

    process.stdout.write(
      `Demo seed complete. Created: ${createdCount}, Skipped: ${skippedCount}, Total: ${DEMO_PRODUCTS.length}\n`
    );
  } finally {
    if (login.refreshToken) {
      await fetch(`${baseUrl}/api/v1/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: login.refreshToken }),
      }).catch(() => undefined);
    }
  }
}

main().catch((err) => {
  process.stderr.write(`Demo seed failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
