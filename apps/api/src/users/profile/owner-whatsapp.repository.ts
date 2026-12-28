import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../../common/database/prisma.service';

const userSelect = {
  id: true,
  restaurantId: true,
  status: true,
  waPhone: true,
  waPhoneVerifiedAt: true,
  waOptIn: true,
} satisfies Prisma.UserSelect;

const verificationSelect = {
  id: true,
  phone: true,
  codeHash: true,
  expiresAt: true,
  attemptsLeft: true,
  createdAt: true,
} satisfies Prisma.WhatsAppPhoneVerificationSelect;

export type OwnerWhatsAppUser = Prisma.UserGetPayload<{ select: typeof userSelect }>;
export type PhoneVerificationRecord = Prisma.WhatsAppPhoneVerificationGetPayload<{
  select: typeof verificationSelect;
}>;

@Injectable()
export class OwnerWhatsAppRepository {
  constructor(private readonly prisma: PrismaService) {}

  findUser(userId: string): Promise<OwnerWhatsAppUser | null> {
    return this.prisma.user.findUnique({ where: { id: userId }, select: userSelect });
  }

  latestPending(userId: string): Promise<PhoneVerificationRecord | null> {
    return this.prisma.whatsAppPhoneVerification.findFirst({
      where: { userId, consumedAt: null },
      orderBy: { createdAt: 'desc' },
      select: verificationSelect,
    });
  }

  /** Replaces any unused code with a new one. */
  async createVerification(data: {
    id: string;
    userId: string;
    phone: string;
    codeHash: string;
    expiresAt: Date;
    attemptsLeft: number;
  }): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.whatsAppPhoneVerification.updateMany({
        where: { userId: data.userId, consumedAt: null },
        data: { consumedAt: new Date() },
      }),
      this.prisma.whatsAppPhoneVerification.create({ data }),
    ]);
  }

  async deleteVerification(id: string): Promise<void> {
    await this.prisma.whatsAppPhoneVerification.deleteMany({ where: { id } });
  }

  /**
   * Spends one attempt before the code is compared, so parallel guesses can't exceed the limit.
   * Returns false when the code is used, expired or out of attempts.
   */
  async claimAttempt(id: string, now: Date): Promise<boolean> {
    const { count } = await this.prisma.whatsAppPhoneVerification.updateMany({
      where: { id, consumedAt: null, attemptsLeft: { gt: 0 }, expiresAt: { gt: now } },
      data: { attemptsLeft: { decrement: 1 } },
    });
    return count === 1;
  }

  async markVerified(params: {
    userId: string;
    verificationId: string;
    phone: string;
  }): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.whatsAppPhoneVerification.update({
        where: { id: params.verificationId },
        data: { consumedAt: now },
      }),
      this.prisma.user.update({
        where: { id: params.userId },
        data: { waPhone: params.phone, waPhoneVerifiedAt: now, waOptIn: true },
      }),
    ]);
  }

  /** Saves a number as verified without a code (PHONE_VERIFICATION_DISABLED only). */
  async setVerifiedNumber(userId: string, phone: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { waPhone: phone, waPhoneVerifiedAt: new Date(), waOptIn: true },
    });
  }

  async setOptIn(userId: string, optIn: boolean): Promise<void> {
    await this.prisma.user.update({ where: { id: userId }, data: { waOptIn: optIn } });
  }

  async removeNumber(userId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.whatsAppPhoneVerification.updateMany({
        where: { userId, consumedAt: null },
        data: { consumedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: { waPhone: null, waPhoneVerifiedAt: null, waOptIn: false },
      }),
    ]);
  }
}
