import type { PrismaClient, User, UserRole } from '@prisma/client';

export type StaffRecord = Pick<
  User,
  'id' | 'name' | 'username' | 'email' | 'role' | 'active' | 'createdAt' | 'updatedAt'
>;

const STAFF_SELECT = {
  id: true,
  name: true,
  username: true,
  email: true,
  role: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface StaffStore {
  listStaff(skip: number, take: number): Promise<{ items: StaffRecord[]; total: number }>;
  findByEmail(email: string): Promise<Pick<User, 'id' | 'email'> | null>;
  findByUsername(username: string): Promise<Pick<User, 'id' | 'username'> | null>;
  findStaffById(id: string): Promise<StaffRecord | null>;
  createStaff(input: {
    name: string;
    username: string;
    email?: string | null;
    role: Extract<UserRole, 'staff' | 'admin'>;
    passwordHash: string;
    resetTokenHash?: string;
    resetExpiresAt?: Date;
  }): Promise<StaffRecord>;
  updateStaffAndRevokeSessions(input: {
    id: string;
    name?: string;
    role?: Extract<UserRole, 'staff' | 'admin'>;
    active?: boolean;
    revokeSessions: boolean;
  }): Promise<StaffRecord>;
  resetPasswordAndRevokeSessions(id: string, passwordHash: string): Promise<StaffRecord>;
}

export class StaffRepository implements StaffStore {
  constructor(private readonly prisma: PrismaClient) {}

  async listStaff(skip: number, take: number): Promise<{ items: StaffRecord[]; total: number }> {
    const where = { role: { in: ['staff', 'admin'] as UserRole[] } };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: STAFF_SELECT,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total };
  }

  findByEmail(email: string): Promise<Pick<User, 'id' | 'email'> | null> {
    return this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true },
    });
  }

  findByUsername(username: string): Promise<Pick<User, 'id' | 'username'> | null> {
    return this.prisma.user.findUnique({
      where: { username },
      select: { id: true, username: true },
    });
  }

  findStaffById(id: string): Promise<StaffRecord | null> {
    return this.prisma.user.findFirst({
      where: {
        id,
        role: { in: ['staff', 'admin'] },
      },
      select: STAFF_SELECT,
    });
  }

  createStaff(input: {
    name: string;
    username: string;
    email?: string | null;
    role: Extract<UserRole, 'staff' | 'admin'>;
    passwordHash: string;
    resetTokenHash?: string;
    resetExpiresAt?: Date;
  }): Promise<StaffRecord> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: input.name,
          username: input.username,
          email: input.email ?? null,
          role: input.role,
          passwordHash: input.passwordHash,
          active: true,
        },
        select: STAFF_SELECT,
      });

      if (input.resetTokenHash && input.resetExpiresAt) {
        await tx.passwordResetToken.create({
          data: {
            userId: user.id,
            tokenHash: input.resetTokenHash,
            expiresAt: input.resetExpiresAt,
          },
        });
      }

      return user;
    });
  }

  updateStaffAndRevokeSessions(input: {
    id: string;
    name?: string;
    role?: Extract<UserRole, 'staff' | 'admin'>;
    active?: boolean;
    revokeSessions: boolean;
  }): Promise<StaffRecord> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: input.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.role !== undefined ? { role: input.role } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
        select: STAFF_SELECT,
      });

      if (input.revokeSessions) {
        await tx.session.updateMany({
          where: { userId: input.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await tx.devicePushToken.updateMany({
          where: { userId: input.id, active: true },
          data: { active: false },
        });
      }

      return updated;
    });
  }

  async resetPasswordAndRevokeSessions(id: string, passwordHash: string): Promise<StaffRecord> {
    const [updated] = await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: { passwordHash },
        select: STAFF_SELECT,
      }),
      this.prisma.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.devicePushToken.updateMany({
        where: { userId: id, active: true },
        data: { active: false },
      }),
    ]);
    return updated;
  }
}
