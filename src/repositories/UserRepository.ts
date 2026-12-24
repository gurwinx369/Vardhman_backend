import type { Address, PrismaClient, Product, ProductImage, ProductVariant, School, User } from '@prisma/client';
import type { ProductWithRelations } from '../services/productFormatters';
import { PRODUCT_INCLUDE } from './CatalogRepository';

export type ProfileUserRecord = User & {
  userSchools: Array<{
    school: Pick<School, 'id' | 'slug' | 'name' | 'shortName' | 'board' | 'logoUrl'>;
  }>;
};

export type CartItemWithDetails = {
  variantId: string;
  qty: number;
  variant: ProductVariant & {
    product: Product & {
      school: Pick<School, 'shortName' | 'name' | 'showInCustomerApp' | 'deletedAt'> | null;
      images: ProductImage[];
    };
  };
};

export interface AddressWriteData {
  name: string;
  phone: string;
  line: string;
  city: string;
  state: string;
  pincode: string;
  isDefault?: boolean;
}

export interface UserStore {
  getProfile(userId: string): Promise<ProfileUserRecord | null>;
  findEmailOwner(email: string): Promise<{ id: string } | null>;
  countValidPublicSchools(schoolIds: string[]): Promise<number>;
  updateProfile(
    userId: string,
    data: { name?: string; email?: string | null; schoolIds?: string[] }
  ): Promise<ProfileUserRecord>;

  listAddresses(userId: string): Promise<Address[]>;
  createAddress(userId: string, data: AddressWriteData): Promise<Address>;
  updateAddress(userId: string, addressId: string, data: AddressWriteData): Promise<Address | null>;
  deleteAddress(userId: string, addressId: string): Promise<boolean>;

  getCartItems(userId: string): Promise<CartItemWithDetails[]>;
  saveCartItems(
    userId: string,
    items: Array<{ variantId: string; qty: number }>,
    merge: boolean
  ): Promise<CartItemWithDetails[]>;
  findExistingVariantIds(variantIds: string[]): Promise<Set<string>>;

  getWishlistProducts(userId: string): Promise<ProductWithRelations[]>;
  replaceWishlist(userId: string, productIds: string[]): Promise<ProductWithRelations[]>;
}

const CART_ITEM_INCLUDE = {
  variant: {
    include: {
      product: {
        include: {
          school: {
            select: {
              shortName: true,
              name: true,
              showInCustomerApp: true,
              deletedAt: true,
            },
          },
          images: { orderBy: { sortOrder: 'asc' as const } },
        },
      },
    },
  },
};

export class UserRepository implements UserStore {
  constructor(private readonly prisma: PrismaClient) {}

  getProfile(userId: string): Promise<ProfileUserRecord | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        userSchools: {
          where: { school: { deletedAt: null } },
          include: {
            school: {
              select: {
                id: true,
                slug: true,
                name: true,
                shortName: true,
                board: true,
                logoUrl: true,
              },
            },
          },
        },
      },
    });
  }

  findEmailOwner(email: string): Promise<{ id: string } | null> {
    return this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
  }

  countValidPublicSchools(schoolIds: string[]): Promise<number> {
    if (schoolIds.length === 0) return Promise.resolve(0);
    return this.prisma.school.count({
      where: {
        id: { in: schoolIds },
        showInCustomerApp: true,
        deletedAt: null,
      },
    });
  }

  async updateProfile(
    userId: string,
    data: { name?: string; email?: string | null; schoolIds?: string[] }
  ): Promise<ProfileUserRecord> {
    await this.prisma.$transaction(async (tx) => {
      const scalar: { name?: string; email?: string | null } = {};
      if (data.name !== undefined) scalar.name = data.name;
      if (data.email !== undefined) scalar.email = data.email;
      if (Object.keys(scalar).length > 0) {
        await tx.user.update({ where: { id: userId }, data: scalar });
      }
      if (data.schoolIds !== undefined) {
        await tx.userSchool.deleteMany({ where: { userId } });
        if (data.schoolIds.length > 0) {
          await tx.userSchool.createMany({
            data: data.schoolIds.map((schoolId) => ({ userId, schoolId })),
          });
        }
      }
    });

    const updated = await this.getProfile(userId);
    return updated!;
  }

  listAddresses(userId: string): Promise<Address[]> {
    return this.prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  createAddress(userId: string, data: AddressWriteData): Promise<Address> {
    return this.prisma.$transaction(async (tx) => {
      const count = await tx.address.count({ where: { userId } });
      const makeDefault = count === 0 || Boolean(data.isDefault);
      if (makeDefault) {
        await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      }
      return tx.address.create({
        data: {
          userId,
          name: data.name,
          phone: data.phone,
          line: data.line,
          city: data.city,
          state: data.state,
          pincode: data.pincode,
          isDefault: makeDefault,
        },
      });
    });
  }

  updateAddress(
    userId: string,
    addressId: string,
    data: AddressWriteData
  ): Promise<Address | null> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.address.findFirst({ where: { id: addressId, userId } });
      if (!existing) return null;
      if (data.isDefault === true) {
        await tx.address.updateMany({
          where: { userId, isDefault: true, id: { not: addressId } },
          data: { isDefault: false },
        });
      }
      return tx.address.update({
        where: { id: addressId },
        data: {
          name: data.name,
          phone: data.phone,
          line: data.line,
          city: data.city,
          state: data.state,
          pincode: data.pincode,
          ...(data.isDefault !== undefined ? { isDefault: data.isDefault } : {}),
        },
      });
    });
  }

  async deleteAddress(userId: string, addressId: string): Promise<boolean> {
    const res = await this.prisma.address.deleteMany({ where: { id: addressId, userId } });
    return res.count > 0;
  }

  async getCartItems(userId: string): Promise<CartItemWithDetails[]> {
    const cart = await this.prisma.cart.findUnique({
      where: { userId },
      include: {
        items: {
          include: CART_ITEM_INCLUDE,
          orderBy: { variantId: 'asc' },
        },
      },
    });
    return cart?.items ?? [];
  }

  async findExistingVariantIds(variantIds: string[]): Promise<Set<string>> {
    if (variantIds.length === 0) return new Set();
    const rows = await this.prisma.productVariant.findMany({
      where: {
        id: { in: variantIds },
        product: { deletedAt: null },
      },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  async saveCartItems(
    userId: string,
    items: Array<{ variantId: string; qty: number }>,
    merge: boolean
  ): Promise<CartItemWithDetails[]> {
    await this.prisma.$transaction(async (tx) => {
      const cart = await tx.cart.upsert({
        where: { userId },
        update: {},
        create: { userId },
      });

      const merged = new Map<string, number>();
      if (merge) {
        const current = await tx.cartItem.findMany({ where: { cartId: cart.id } });
        for (const c of current) merged.set(c.variantId, c.qty);
      }
      for (const item of items) {
        const nextQty = Math.min(50, (merged.get(item.variantId) ?? 0) + item.qty);
        merged.set(item.variantId, nextQty);
      }

      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      if (merged.size > 0) {
        await tx.cartItem.createMany({
          data: [...merged.entries()].map(([variantId, qty]) => ({
            cartId: cart.id,
            variantId,
            qty,
          })),
        });
      }
    });

    return this.getCartItems(userId);
  }

  async getWishlistProducts(userId: string): Promise<ProductWithRelations[]> {
    const entries = await this.prisma.wishlist.findMany({
      where: {
        userId,
        product: {
          draft: false,
          deletedAt: null,
          OR: [{ schoolId: null }, { school: { showInCustomerApp: true, deletedAt: null } }],
        },
      },
      include: { product: { include: PRODUCT_INCLUDE } },
      orderBy: { createdAt: 'desc' },
    });
    return entries.map((e) => e.product);
  }

  async replaceWishlist(userId: string, productIds: string[]): Promise<ProductWithRelations[]> {
    const validProducts =
      productIds.length > 0
        ? await this.prisma.product.findMany({
            where: {
              id: { in: productIds },
              draft: false,
              deletedAt: null,
              OR: [{ schoolId: null }, { school: { showInCustomerApp: true, deletedAt: null } }],
            },
            select: { id: true },
          })
        : [];
    const validIds = validProducts.map((p) => p.id);

    await this.prisma.$transaction(async (tx) => {
      await tx.wishlist.deleteMany({ where: { userId } });
      if (validIds.length > 0) {
        await tx.wishlist.createMany({
          data: validIds.map((productId) => ({ userId, productId })),
        });
      }
    });

    return this.getWishlistProducts(userId);
  }
}
