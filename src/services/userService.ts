import type { Address } from '@prisma/client';
import type { CartItemWithDetails, ProfileUserRecord, UserStore } from '../repositories/UserRepository';
import type { PincodeChecker } from './pincodeService';
import { toWebsiteProductDto, type WebsiteProductDto } from './productFormatters';
import type {
  AddressBodyInput,
  SaveCartInput,
  SaveWishlistInput,
  UpdateProfileInput,
} from '../validators/user.schema';
import { AppError } from '../utils/AppError';
import { paiseToRupees } from '../utils/money';

export interface UserProfileDto {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  schoolIds: string[];
  schools: Array<{
    id: string;
    slug: string;
    name: string;
    shortName: string;
    board: string;
    logoUrl: string | null;
  }>;
}

export interface CartItemDto {
  variantId: string;
  productId: string;
  name: string;
  school: string;
  image: string | null;
  size: string;
  color: string;
  qty: number;
  price: number;
  mrp: number;
  lineTotal: number;
  available: number;
  inStock: boolean;
  exceedsStock: boolean;
  unavailable: boolean;
}

export interface CartDto {
  items: CartItemDto[];
  subtotal: number;
  hasStockIssues: boolean;
}

function toProfileDto(user: ProfileUserRecord): UserProfileDto {
  const schools = user.userSchools.map((us) => us.school);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    schoolIds: schools.map((s) => s.id),
    schools,
  };
}

function buildCartDto(rows: CartItemWithDetails[]): CartDto {
  let subtotalPaise = 0;
  let hasStockIssues = false;

  const items: CartItemDto[] = rows.map((row) => {
    const { variant } = row;
    const { product } = variant;
    const schoolHidden =
      product.school !== null && (!product.school.showInCustomerApp || Boolean(product.school.deletedAt));
    const unavailable = product.draft || Boolean(product.deletedAt) || schoolHidden;
    const available = Math.max(0, variant.stock - variant.reserved);
    const inStock = !unavailable && available > 0;
    const exceedsStock = !unavailable && row.qty > available;
    if (unavailable || !inStock || exceedsStock) hasStockIssues = true;

    const lineTotalPaise = variant.price * row.qty;
    if (!unavailable) subtotalPaise += lineTotalPaise;

    return {
      variantId: variant.id,
      productId: product.id,
      name: product.name,
      school: product.school?.shortName ?? product.school?.name ?? 'Universal',
      image: product.images[0]?.url ?? null,
      size: variant.size,
      color: variant.color,
      qty: row.qty,
      price: paiseToRupees(variant.price),
      mrp: paiseToRupees(variant.mrp),
      lineTotal: paiseToRupees(lineTotalPaise),
      available,
      inStock,
      exceedsStock,
      unavailable,
    };
  });

  return {
    items,
    subtotal: paiseToRupees(subtotalPaise),
    hasStockIssues,
  };
}

export class UserService {
  constructor(
    private readonly userStore: UserStore,
    private readonly pincodeChecker?: PincodeChecker
  ) {}

  async getProfile(userId: string): Promise<UserProfileDto> {
    const user = await this.userStore.getProfile(userId);
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    return toProfileDto(user);
  }

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<UserProfileDto> {
    if (input.email) {
      const owner = await this.userStore.findEmailOwner(input.email);
      if (owner && owner.id !== userId) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Email address is already in use');
      }
    }

    if (input.schoolIds && input.schoolIds.length > 0) {
      const validCount = await this.userStore.countValidPublicSchools(input.schoolIds);
      if (validCount !== input.schoolIds.length) {
        throw new AppError(400, 'VALIDATION_ERROR', 'One or more selected schools are invalid');
      }
    }

    const updated = await this.userStore.updateProfile(userId, {
      name: input.name,
      email: input.email,
      schoolIds: input.schoolIds,
    });
    return toProfileDto(updated);
  }

  listAddresses(userId: string): Promise<Address[]> {
    return this.userStore.listAddresses(userId);
  }

  async createAddress(userId: string, input: AddressBodyInput): Promise<Address> {
    if (this.pincodeChecker) {
      await this.pincodeChecker.assertServiceable(input.pincode);
    }
    return this.userStore.createAddress(userId, input);
  }

  async updateAddress(
    userId: string,
    addressId: string,
    input: AddressBodyInput
  ): Promise<Address> {
    if (this.pincodeChecker) {
      await this.pincodeChecker.assertServiceable(input.pincode);
    }
    const updated = await this.userStore.updateAddress(userId, addressId, input);
    if (!updated) throw new AppError(404, 'NOT_FOUND', 'Address not found');
    return updated;
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    const deleted = await this.userStore.deleteAddress(userId, addressId);
    if (!deleted) throw new AppError(404, 'NOT_FOUND', 'Address not found');
  }

  async getCart(userId: string): Promise<CartDto> {
    const rows = await this.userStore.getCartItems(userId);
    return buildCartDto(rows);
  }

  async saveCart(userId: string, input: SaveCartInput): Promise<CartDto> {
    // Merge duplicate variantIds in the incoming payload (ignores any client-sent prices)
    const deduped = new Map<string, number>();
    for (const item of input.items) {
      deduped.set(item.variantId, Math.min(50, (deduped.get(item.variantId) ?? 0) + item.qty));
    }

    const requestedIds = [...deduped.keys()];
    const existingIds = await this.userStore.findExistingVariantIds(requestedIds);
    const validItems = requestedIds
      .filter((id) => existingIds.has(id))
      .map((variantId) => ({ variantId, qty: deduped.get(variantId)! }));

    const rows = await this.userStore.saveCartItems(userId, validItems, input.merge);
    return buildCartDto(rows);
  }

  async getWishlist(userId: string): Promise<WebsiteProductDto[]> {
    const products = await this.userStore.getWishlistProducts(userId);
    return products.map(toWebsiteProductDto);
  }

  async replaceWishlist(userId: string, input: SaveWishlistInput): Promise<WebsiteProductDto[]> {
    const products = await this.userStore.replaceWishlist(userId, input.productIds);
    return products.map(toWebsiteProductDto);
  }
}
