import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../database/prisma.service';
import { roleAccessSelect } from './role-access';
import { subscriptionSummarySelect } from './subscription-summary';

const actorSelect = {
  restaurantId: true,
  roleId: true,
  status: true,
  authVersion: true,
  emailVerifiedAt: true,
  mustChangePassword: true,
  lastSeenAt: true,
  restaurant: {
    select: {
      onboardingCompletedAt: true,
      lastActiveAt: true,
      subscription: { select: subscriptionSummarySelect },
      entitlements: { select: { featureKey: true } },
    },
  },
  role: { select: roleAccessSelect },
} satisfies Prisma.UserSelect;

export type ActorRecord = Prisma.UserGetPayload<{ select: typeof actorSelect }>;

@Injectable()
export class ActorRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(userId: string): Promise<ActorRecord | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: actorSelect,
    });
  }

  /** Conditional write so concurrent requests from one user cost at most one update a minute. */
  async touchLastSeen(userId: string, now: Date): Promise<void> {
    await this.prisma.user.updateMany({
      where: {
        id: userId,
        OR: [
          { lastSeenAt: null },
          { lastSeenAt: { lt: new Date(now.getTime() - LAST_SEEN_THROTTLE_MS) } },
        ],
      },
      data: { lastSeenAt: now },
    });
  }

  /** Conditional write so a busy restaurant costs at most one update per throttle window. */
  async touchRestaurantActive(restaurantId: string, now: Date): Promise<void> {
    await this.prisma.restaurant.updateMany({
      where: {
        id: restaurantId,
        OR: [
          { lastActiveAt: null },
          { lastActiveAt: { lt: new Date(now.getTime() - LAST_ACTIVE_THROTTLE_MS) } },
        ],
      },
      data: { lastActiveAt: now },
    });
  }
}

/** How often `restaurants.last_active_at` (Master Admin "Last active") is refreshed. */
export const LAST_ACTIVE_THROTTLE_MS = 5 * 60_000;

/** How often `users.last_seen_at` is refreshed by authenticated traffic. */
export const LAST_SEEN_THROTTLE_MS = 60_000;
