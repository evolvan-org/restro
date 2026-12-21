import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type ChangePasswordRequest,
  type ChangePasswordResponse,
  type ProfileResponse,
  profileResponseSchema,
  type SetApprovalPinRequest,
  type SubscriptionSummary,
  type UpdateProfileRequest,
} from '@rms/api-contract';
import { resolveFeatures, subscriptionState } from '@rms/entitlements';
import { compare, hash } from 'bcrypt';

import type { Actor } from '../../common/auth/authenticated-request';
import { BCRYPT_ROUNDS } from '../../common/auth/password';
import { effectivePermissions } from '../../common/auth/role-access';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { type ProfileRecord, ProfileRepository } from './profile.repository';

@Injectable()
export class ProfileService {
  constructor(
    private readonly profileRepository: ProfileRepository,
    private readonly limits: RateLimitService,
  ) {}

  async getProfile(userId: string): Promise<ProfileResponse> {
    const profile = await this.profileRepository.findById(userId);
    return this.toProfileResponse(profile);
  }

  async updateProfile(userId: string, input: UpdateProfileRequest): Promise<ProfileResponse> {
    const existing = await this.profileRepository.findById(userId);
    this.assertActive(existing);

    const updated = await this.profileRepository.updateById(userId, {
      name: input.name,
      phone: input.phone?.trim() || null,
    });

    return this.toProfileResponse(updated);
  }

  /** Marks the welcome tour finished or skipped; calling it again keeps the first time. */
  async completeTour(userId: string): Promise<ProfileResponse> {
    this.assertActive(await this.profileRepository.findById(userId));
    await this.profileRepository.markTourCompleted(userId);
    return this.getProfile(userId);
  }

  async changePassword(
    userId: string,
    input: ChangePasswordRequest,
  ): Promise<ChangePasswordResponse> {
    const user = await this.profileRepository.findPasswordById(userId);

    if (!user || user.status !== 'ACTIVE' || !user.passwordHash) {
      throw new UnauthorizedException('User account is not active');
    }

    const currentPasswordMatches = await compare(input.currentPassword, user.passwordHash);
    if (!currentPasswordMatches) {
      throw new BadRequestException('Current password is incorrect');
    }

    const passwordHash = await hash(input.newPassword, BCRYPT_ROUNDS);
    await this.profileRepository.updatePasswordById(userId, passwordHash);

    return { message: 'Password updated. Please sign in again.' };
  }

  /** Sets or changes the manager approval PIN (REST-133) after re-checking the password. */
  async setApprovalPin(
    actor: Actor,
    input: SetApprovalPinRequest,
  ): Promise<ChangePasswordResponse> {
    await this.limits.consume('BILL_APPROVAL_PIN', actor.userId, 5, 5 * 60_000);
    const user = await this.profileRepository.findPasswordById(actor.userId);
    if (!user || user.status !== 'ACTIVE' || !user.passwordHash) {
      throw new UnauthorizedException('User account is not active');
    }
    if (!(await compare(input.currentPassword, user.passwordHash))) {
      throw new BadRequestException('Current password is incorrect');
    }
    const pinHash = await hash(input.pin, BCRYPT_ROUNDS);
    await this.profileRepository.setApprovalPinHash(actor.userId, actor.restaurantId, pinHash);
    return { message: 'Approval PIN saved' };
  }

  private toProfileResponse(profile: ProfileRecord | null): ProfileResponse {
    this.assertActive(profile);
    const { subscription, entitlements } = profile.restaurant;
    // Every restaurant gets one at signup or from the REST-165 backfill; a gap is a data bug.
    if (!subscription) {
      throw new InternalServerErrorException(
        `Restaurant ${profile.restaurantId} has no subscription`,
      );
    }

    return profileResponseSchema.parse({
      id: profile.id,
      name: profile.name,
      email: profile.email,
      phone: profile.phone,
      role: profile.role.name,
      permissions: effectivePermissions(profile.role),
      emailVerifiedAt: profile.emailVerifiedAt?.toISOString() ?? null,
      onboarding: profile.restaurant.onboardingCompletedAt ? 'COMPLETED' : 'PENDING',
      mustChangePassword: profile.mustChangePassword,
      hasApprovalPin: profile.approvalPinHash !== null,
      tourCompletedAt: profile.tourCompletedAt?.toISOString() ?? null,
      features: resolveFeatures({
        isAllAccess: subscription.package.isAllAccess,
        keys: entitlements.map((entitlement) => entitlement.featureKey),
      }),
      subscription: toSubscriptionSummary(subscription, new Date()),
    });
  }

  private assertActive(profile: ProfileRecord | null): asserts profile is ProfileRecord {
    if (!profile || profile.status !== 'ACTIVE') {
      throw new UnauthorizedException('User account is not active');
    }
  }
}

type SubscriptionRecord = NonNullable<ProfileRecord['restaurant']['subscription']>;

function toSubscriptionSummary(sub: SubscriptionRecord, now: Date): SubscriptionSummary {
  return {
    package: { id: sub.package.id, key: sub.package.key, name: sub.package.name },
    status: sub.status,
    state: subscriptionState(sub, now),
    interval: sub.interval,
    trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
    currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
    complimentary: sub.status === 'COMPLIMENTARY',
    pendingPackage: sub.pendingPackage,
    pendingChangeAt: sub.pendingChangeAt?.toISOString() ?? null,
  };
}
