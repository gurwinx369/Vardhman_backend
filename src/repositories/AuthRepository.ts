import type { PrismaClient, OtpCode, PasswordResetToken, Session, User } from '@prisma/client';
import type { UserRole } from '../types/auth';

export interface AuthUserLookup {
  findActiveById(id: string): Promise<User | null>;
}

export interface AuthStore extends AuthUserLookup {
  findUserByEmail(email: string): Promise<User | null>;
  findUserByUsername(username: string): Promise<User | null>;
  findUserByPhone(phone: string): Promise<User | null>;
  findUserByGoogleSub(googleSub: string): Promise<User | null>;
  createCustomerUser(phone: string, name: string): Promise<User>;
  createEmailCustomerUser(input: {
    name: string;
    email: string;
    passwordHash: string;
    phone?: string;
  }): Promise<User>;
  createGoogleCustomerUser(input: {
    name: string;
    email: string;
    googleSub: string;
  }): Promise<User>;
  linkGoogleSub(
    userId: string,
    googleSub: string,
    clearUnverifiedPassword: boolean
  ): Promise<User>;
  getLatestOtp(phone: string): Promise<OtpCode | null>;
  createOtp(phone: string, codeHash: string, expiresAt: Date): Promise<OtpCode>;
  incrementOtpAttempts(id: string): Promise<OtpCode>;
  consumeOtp(id: string): Promise<void>;
  createSession(userId: string, refreshTokenHash: string, expiresAt: Date): Promise<Session>;
  findSessionByTokenHash(hash: string): Promise<(Session & { user: User }) | null>;
  rotateSession(
    oldSessionId: string,
    userId: string,
    newRefreshTokenHash: string,
    newExpiresAt: Date
  ): Promise<Session>;
  revokeSessionByTokenHash(hash: string): Promise<void>;
  revokeAllUserSessions(userId: string): Promise<void>;
  createPasswordResetToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date
  ): Promise<PasswordResetToken>;
  findPasswordResetToken(hash: string): Promise<(PasswordResetToken & { user: User }) | null>;
  completePasswordReset(tokenId: string, userId: string, passwordHash: string): Promise<void>;
}

export class AuthRepository implements AuthStore {
  constructor(private readonly prisma: PrismaClient) {}

  findActiveById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  findUserByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email } });
  }

  findUserByUsername(username: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { username } });
  }

  findUserByPhone(phone: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { phone } });
  }

  findUserByGoogleSub(googleSub: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { googleSub } });
  }

  createCustomerUser(phone: string, name: string): Promise<User> {
    return this.prisma.user.create({
      data: {
        phone,
        name,
        role: 'customer' satisfies UserRole,
        active: true,
      },
    });
  }

  createEmailCustomerUser(input: {
    name: string;
    email: string;
    passwordHash: string;
    phone?: string;
  }): Promise<User> {
    return this.prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash: input.passwordHash,
        ...(input.phone ? { phone: input.phone } : {}),
        role: 'customer' satisfies UserRole,
        active: true,
      },
    });
  }

  createGoogleCustomerUser(input: {
    name: string;
    email: string;
    googleSub: string;
  }): Promise<User> {
    return this.prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        googleSub: input.googleSub,
        emailVerifiedAt: new Date(),
        role: 'customer' satisfies UserRole,
        passwordHash: null,
        active: true,
      },
    });
  }

  linkGoogleSub(
    userId: string,
    googleSub: string,
    clearUnverifiedPassword: boolean
  ): Promise<User> {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        googleSub,
        emailVerifiedAt: new Date(),
        ...(clearUnverifiedPassword ? { passwordHash: null } : {}),
      },
    });
  }

  getLatestOtp(phone: string): Promise<OtpCode | null> {
    return this.prisma.otpCode.findFirst({
      where: { phone },
      orderBy: { createdAt: 'desc' },
    });
  }

  createOtp(phone: string, codeHash: string, expiresAt: Date): Promise<OtpCode> {
    return this.prisma.otpCode.create({
      data: { phone, codeHash, expiresAt },
    });
  }

  incrementOtpAttempts(id: string): Promise<OtpCode> {
    return this.prisma.otpCode.update({
      where: { id },
      data: { attempts: { increment: 1 } },
    });
  }

  async consumeOtp(id: string): Promise<void> {
    await this.prisma.otpCode.update({
      where: { id },
      data: { consumedAt: new Date() },
    });
  }

  createSession(userId: string, refreshTokenHash: string, expiresAt: Date): Promise<Session> {
    return this.prisma.session.create({
      data: { userId, refreshTokenHash, expiresAt },
    });
  }

  findSessionByTokenHash(hash: string): Promise<(Session & { user: User }) | null> {
    return this.prisma.session.findUnique({
      where: { refreshTokenHash: hash },
      include: { user: true },
    });
  }

  async rotateSession(
    oldSessionId: string,
    userId: string,
    newRefreshTokenHash: string,
    newExpiresAt: Date
  ): Promise<Session> {
    const [, nextSession] = await this.prisma.$transaction([
      this.prisma.session.update({
        where: { id: oldSessionId },
        data: { revokedAt: new Date() },
      }),
      this.prisma.session.create({
        data: {
          userId,
          refreshTokenHash: newRefreshTokenHash,
          expiresAt: newExpiresAt,
        },
      }),
    ]);
    return nextSession;
  }

  async revokeSessionByTokenHash(hash: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { refreshTokenHash: hash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllUserSessions(userId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  createPasswordResetToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date
  ): Promise<PasswordResetToken> {
    return this.prisma.passwordResetToken.create({
      data: { userId, tokenHash, expiresAt },
    });
  }

  findPasswordResetToken(hash: string): Promise<(PasswordResetToken & { user: User }) | null> {
    return this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: hash },
      include: { user: true },
    });
  }

  async completePasswordReset(tokenId: string, userId: string, passwordHash: string): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.passwordResetToken.update({
        where: { id: tokenId },
        data: { usedAt: now },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash },
      }),
      // Revoke every active session on password reset
      this.prisma.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
  }
}
