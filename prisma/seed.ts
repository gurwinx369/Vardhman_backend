/**
 * Database seed entrypoint.
 *
 * - Always seeds the 7 canonical uniform categories from Vardhman_Backend_Work.docx (p. 2).
 * - Optionally seeds the first admin account if SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD are set.
 * - Real schools, products, and prices await client confirmation (docx p. 18).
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

  const passwordHash = await hashPassword(password);
  await prisma.user.upsert({
    where: { email },
    update: { name, role: 'admin', active: true, passwordHash },
    create: { name, email, role: 'admin', active: true, passwordHash },
  });

  process.stdout.write('Seeded initial admin account successfully.\n');
}

async function main() {
  await prisma.$queryRaw`SELECT 1`;
  await seedCategories();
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
