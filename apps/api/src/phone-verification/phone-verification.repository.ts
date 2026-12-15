import { Injectable } from '@nestjs/common';
import { type PhoneOtpPurpose, type Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';

/** Who a code belongs to: a proof issued for one scope never works for another. */
export type OtpScope = { purpose: PhoneOtpPurpose; restaurantId: string | null };

export type OtpChallengeRecord = {
  id: string;
  phone: string;
  codeHash: string;
  attemptCount: number;
  expiresAt: Date;
  verifiedAt: Date | null;
};

const challengeSelect = {
  id: true,
  phone: true,
  codeHash: true,
  attemptCount: true,
  expiresAt: true,
  verifiedAt: true,
} satisfies Prisma.PhoneOtpChallengeSelect;

@Injectable()
export class PhoneVerificationRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The newest code sent to this number for this scope, for the resend cooldown. */
  async latestSentAt(scope: OtpScope, phone: string): Promise<Date | null> {
    const latest = await this.prisma.phoneOtpChallenge.findFirst({
      where: { phone, purpose: scope.purpose, restaurantId: scope.restaurantId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return latest?.createdAt ?? null;
  }

  /**
   * Stores a new code and retires older unused codes for the same number and scope, so only the
   * newest code works and wrong guesses can't be spread over several live codes.
   */
  async create(input: {
    id: string;
    scope: OtpScope;
    phone: string;
    codeHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    const { scope } = input;
    await this.prisma.$transaction([
      this.prisma.phoneOtpChallenge.updateMany({
        where: {
          phone: input.phone,
          purpose: scope.purpose,
          restaurantId: scope.restaurantId,
          verifiedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { expiresAt: input.now },
      }),
      this.prisma.phoneOtpChallenge.create({
        data: {
          id: input.id,
          phone: input.phone,
          purpose: scope.purpose,
          restaurantId: scope.restaurantId,
          codeHash: input.codeHash,
          expiresAt: input.expiresAt,
        },
        select: { id: true },
      }),
    ]);
  }

  /** Removes a code whose message never left, so it neither works nor holds the resend cooldown. */
  async delete(id: string): Promise<void> {
    await this.prisma.phoneOtpChallenge.deleteMany({ where: { id } });
  }

  find(scope: OtpScope, id: string): Promise<OtpChallengeRecord | null> {
    return this.prisma.phoneOtpChallenge.findFirst({
      where: { id, purpose: scope.purpose, restaurantId: scope.restaurantId },
      select: challengeSelect,
    });
  }

  /**
   * Counts one guess before the code is compared, atomically, so parallel guesses can't exceed
   * the limit. Returns the new attempt count, or null once the limit is already reached (or the
   * code was verified meanwhile).
   */
  async recordAttempt(id: string, maxAttempts: number): Promise<number | null> {
    const rows = await this.prisma.$queryRaw<{ attempt_count: number }[]>`
      UPDATE phone_otp_challenges
      SET attempt_count = attempt_count + 1
      WHERE id = ${id}::uuid AND attempt_count < ${maxAttempts} AND verified_at IS NULL
      RETURNING attempt_count`;
    return rows[0]?.attempt_count ?? null;
  }

  /** Marks the code verified and stores the proof's hash; false if another request won. */
  async markVerified(input: {
    id: string;
    tokenHash: string;
    verifiedAt: Date;
    proofExpiresAt: Date;
  }): Promise<boolean> {
    const result = await this.prisma.phoneOtpChallenge.updateMany({
      where: { id: input.id, verifiedAt: null },
      data: {
        verifiedAt: input.verifiedAt,
        verificationTokenHash: input.tokenHash,
        expiresAt: input.proofExpiresAt,
      },
    });
    return result.count === 1;
  }

  /**
   * Uses up a proof inside the caller's transaction, so a failed save (table taken, email
   * registered) rolls the consumption back and the guest needn't verify again. Returns when the
   * phone was verified, or null if the proof is unknown, expired, used, or for another number or
   * scope.
   */
  async consumeIn(
    tx: Prisma.TransactionClient,
    input: { scope: OtpScope; phone: string; tokenHash: string; now: Date },
  ): Promise<Date | null> {
    const rows = await tx.$queryRaw<{ verified_at: Date }[]>`
      UPDATE phone_otp_challenges
      SET consumed_at = ${input.now}
      WHERE verification_token_hash = ${input.tokenHash}
        AND purpose = ${input.scope.purpose}::"PhoneOtpPurpose"
        AND restaurant_id IS NOT DISTINCT FROM ${input.scope.restaurantId}::uuid
        AND phone = ${input.phone}
        AND verified_at IS NOT NULL
        AND consumed_at IS NULL
        AND expires_at > ${input.now}
      RETURNING verified_at`;
    return rows[0]?.verified_at ?? null;
  }

  /** Housekeeping: codes and proofs are worthless a day after they expire. */
  async deleteExpiredBefore(cutoff: Date): Promise<void> {
    await this.prisma.phoneOtpChallenge.deleteMany({ where: { expiresAt: { lt: cutoff } } });
  }
}
