import type { Category, Product, ProductImage, ProductVariant, School } from '@prisma/client';
import { paiseToRupees } from '../utils/money';

export type ProductWithRelations = Product & {
  school: Pick<School, 'id' | 'slug' | 'name' | 'shortName' | 'board' | 'showInCustomerApp' | 'deletedAt'> | null;
  category: Pick<Category, 'id' | 'slug' | 'label'>;
  variants: ProductVariant[];
  images: ProductImage[];
};

export interface WebsiteProductDto {
  id: string;
  name: string;
  shortName: string;
  category: string;
  price: number;
  mrp: number;
  image: string | null;
  schoolName: string;
  schoolTag: string;
  schoolBadges: string[];
  classRange: string;
  sizes: string[];
  colors: string[];
  inStock: boolean;
  inSet: boolean;
  rating: null;
  reviews: number;
  description: string;
  features: string[];
  specs: Record<string, unknown>;
  fabric: string;
  care: string;
  variants: Array<{
    id: string;
    size: string;
    color: string;
    price: number;
    mrp: number;
    available: number;
  }>;
}

export interface AdminProductDto {
  id: string;
  name: string;
  schoolId: string | null;
  school: string;
  classes: string[];
  price: number;
  mrp: number;
  stock: number;
  draft: boolean;
  inSet: boolean;
  category: string;
  gender: string;
  sku: string;
  description: string;
  image: string | null;
  photos: string[];
  sizes: Array<{
    variantId: string;
    size: string;
    color: string;
    stock: number;
    price: number;
    mrp: number;
  }>;
}

function formatClassRange(classLevels: string[]): string {
  if (classLevels.length === 0) return '';
  if (classLevels.length === 1) return classLevels[0];
  return `${classLevels[0]} to ${classLevels[classLevels.length - 1]}`;
}

function formatDisplayClasses(classLevels: string[]): string[] {
  return classLevels.map((c) => {
    if (c === 'N') return 'Nursery';
    if (c === 'LKG' || c === 'UKG') return c;
    return `Class ${c}`;
  });
}

function sortVariants(variants: ProductVariant[]): ProductVariant[] {
  return [...variants].sort((a, b) => a.sizeSortOrder - b.sizeSortOrder || a.size.localeCompare(b.size));
}

export function toWebsiteProductDto(product: ProductWithRelations): WebsiteProductDto {
  const variants = sortVariants(product.variants);
  const images = [...product.images].sort((a, b) => a.sortOrder - b.sortOrder);
  const prices = variants.map((v) => v.price);
  const mrps = variants.map((v) => v.mrp);
  const minPricePaise = prices.length ? Math.min(...prices) : 0;
  const minMrpPaise = mrps.length ? Math.min(...mrps) : 0;

  const formattedVariants = variants.map((v) => ({
    id: v.id,
    size: v.size,
    color: v.color,
    price: paiseToRupees(v.price),
    mrp: paiseToRupees(v.mrp),
    available: Math.max(0, v.stock - v.reserved),
  }));

  const uniqueSizes = [...new Set(variants.map((v) => v.size))];
  const uniqueColors = [...new Set(variants.map((v) => v.color))];

  return {
    id: product.id,
    name: product.name,
    shortName: product.shortName,
    category: product.category.slug,
    price: paiseToRupees(minPricePaise),
    mrp: paiseToRupees(minMrpPaise),
    image: images[0]?.url ?? null,
    schoolName: product.school?.name ?? 'Universal',
    schoolTag: product.school?.shortName ?? 'Universal',
    schoolBadges: product.school ? [product.school.board] : ['Universal'],
    classRange: formatClassRange(product.classLevels),
    sizes: uniqueSizes,
    colors: uniqueColors,
    inStock: formattedVariants.some((v) => v.available > 0),
    inSet: product.inSet,
    rating: null,
    reviews: 0,
    description: product.description ?? '',
    features: product.features,
    specs: (product.specs && typeof product.specs === 'object' ? product.specs : {}) as Record<string, unknown>,
    fabric: product.fabric ?? '',
    care: product.care ?? '',
    variants: formattedVariants,
  };
}

export function toAdminProductDto(product: ProductWithRelations): AdminProductDto {
  const variants = sortVariants(product.variants);
  const images = [...product.images].sort((a, b) => a.sortOrder - b.sortOrder);
  const prices = variants.map((v) => v.price);
  const mrps = variants.map((v) => v.mrp);
  const minPricePaise = prices.length ? Math.min(...prices) : 0;
  const minMrpPaise = mrps.length ? Math.min(...mrps) : 0;
  const totalStock = variants.reduce((sum, v) => sum + v.stock, 0);

  return {
    id: product.id,
    name: product.name,
    schoolId: product.schoolId,
    school: product.school?.shortName ?? product.school?.name ?? 'Universal',
    classes: formatDisplayClasses(product.classLevels),
    price: paiseToRupees(minPricePaise),
    mrp: paiseToRupees(minMrpPaise),
    stock: totalStock,
    draft: product.draft,
    inSet: product.inSet,
    category: product.category.slug,
    gender: product.gender,
    sku: variants[0]?.sku ?? '',
    description: product.description ?? '',
    image: images[0]?.url ?? null,
    photos: images.map((i) => i.url),
    sizes: variants.map((v) => ({
      variantId: v.id,
      size: v.size,
      color: v.color,
      stock: v.stock,
      price: paiseToRupees(v.price),
      mrp: paiseToRupees(v.mrp),
    })),
  };
}
