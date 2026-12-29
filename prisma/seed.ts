/**
 * Database seed entrypoint.
 *
 * - Always seeds the 7 canonical uniform categories from Vardhman_Backend_Work.docx (p. 2).
 * - Seeds all 23 Bathinda district pincodes (India Post 151xxx series) idempotently.
 * - Optionally seeds the first admin account if SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD are set,
 *   assigning a unique lowercased username (SEED_ADMIN_USERNAME or derived from SEED_ADMIN_EMAIL).
 */
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/utils/crypto';

dotenv.config({ quiet: true });

const prisma = new PrismaClient();

const CANONICAL_CATEGORIES = [
  { slug: 'shirts', label: 'Shirts', sortOrder: 1 },
  { slug: 'trousers', label: 'Trousers', sortOrder: 2 },
  { slug: 'skirts', label: 'Skirts', sortOrder: 3 },
  { slug: 'blazers', label: 'Blazers', sortOrder: 4 },
  { slug: 'sweaters', label: 'Sweaters', sortOrder: 5 },
  { slug: 'accessories', label: 'Accessories', sortOrder: 6 },
  { slug: 'footwear', label: 'Footwear', sortOrder: 7 },
];

const BATHINDA_DISTRICT_PINCODES = [
  { pincode: '151001', area: 'Bathinda H.O / Central Bathinda', city: 'Bathinda' },
  { pincode: '151002', area: 'GNDTP Bathinda', city: 'Bathinda' },
  { pincode: '151003', area: 'NFL Bathinda', city: 'Bathinda' },
  { pincode: '151004', area: 'Bathinda Cantt', city: 'Bathinda' },
  { pincode: '151005', area: 'Bathinda City / Bibi Wala', city: 'Bathinda' },
  { pincode: '151006', area: 'NDC Bathinda', city: 'Bathinda' },
  { pincode: '151007', area: 'Air Force Station Bhisiana', city: 'Bathinda' },
  { pincode: '151101', area: 'Bhucho Mandi', city: 'Bathinda' },
  { pincode: '151102', area: 'Nathana', city: 'Bathinda' },
  { pincode: '151103', area: 'Rampura Phul / Rampura Mandi', city: 'Bathinda' },
  { pincode: '151104', area: 'Phul', city: 'Bathinda' },
  { pincode: '151105', area: 'Bhaini Kani', city: 'Bathinda' },
  { pincode: '151106', area: 'Bhai Rupa', city: 'Bathinda' },
  { pincode: '151108', area: 'Salabatpura / Dial Pura Bhai Ka', city: 'Bathinda' },
  { pincode: '151111', area: 'GHTP Lehra Mohabbat', city: 'Bathinda' },
  { pincode: '151201', area: 'Goniana Mandi', city: 'Bathinda' },
  { pincode: '151206', area: 'Bhagta Bhai Ka', city: 'Bathinda' },
  { pincode: '151301', area: 'Raman Mandi', city: 'Bathinda' },
  { pincode: '151302', area: 'Talwandi Sabo', city: 'Bathinda' },
  { pincode: '151401', area: 'Sangat Mandi', city: 'Bathinda' },
  { pincode: '151501', area: 'Bahadurpur / Gobindpura (District Border)', city: 'Bathinda' },
  { pincode: '151509', area: 'Maur Mandi', city: 'Bathinda' },
  { pincode: '151510', area: 'Balloh / Joga (District Border)', city: 'Bathinda' },
];

function deriveAdminUsername(explicitUsername: string | undefined, email: string): string {
  const raw = (explicitUsername?.trim() || email.split('@')[0] || 'admin')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  if (raw.length >= 3 && raw.length <= 32) return raw;
  return `${raw}admin`.slice(0, 32);
}

async function seedCategories() {
  for (const cat of CANONICAL_CATEGORIES) {
    await prisma.category.upsert({
      where: { slug: cat.slug },
      update: { label: cat.label, sortOrder: cat.sortOrder },
      create: cat,
    });
  }
  process.stdout.write(`Seeded ${CANONICAL_CATEGORIES.length} canonical categories.\n`);
}

async function seedBathindaPincodes() {
  for (const entry of BATHINDA_DISTRICT_PINCODES) {
    await prisma.serviceablePincode.upsert({
      where: { pincode: entry.pincode },
      // Do not overwrite admin edits/disabled flags on re-seed
      update: {},
      create: { ...entry, active: true },
    });
  }
  process.stdout.write(`Seeded ${BATHINDA_DISTRICT_PINCODES.length} Bathinda district pincodes.\n`);
}

async function seedFirstAdmin() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const name = process.env.SEED_ADMIN_NAME?.trim() || 'Admin';

  if (!email || !password) {
    process.stdout.write(
      'SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set; skipping admin seed.\n'
    );
    return;
  }

  if (password.length < 10) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 10 characters');
  }

  const username = deriveAdminUsername(process.env.SEED_ADMIN_USERNAME, email);
  const passwordHash = await hashPassword(password);
  await prisma.user.upsert({
    where: { email },
    update: { name, username, role: 'admin', active: true, passwordHash },
    create: { name, username, email, role: 'admin', active: true, passwordHash },
  });

  process.stdout.write(`Seeded initial admin account successfully (username: ${username}).\n`);
}

async function main() {
  await prisma.$queryRaw`SELECT 1`;
  await seedCategories();
  await seedBathindaPincodes();
  await seedFirstAdmin();
  process.stdout.write('Seed completed.\n');
}

main()
  .catch((err) => {
    process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
