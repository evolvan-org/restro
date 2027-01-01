import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@rms/db';
import type { QuoteRefusal } from '@rms/entitlements';

import type {
  PackageRecord,
  SubscriptionRecord,
  SubscriptionsRepository,
} from './subscriptions.repository';

export const REFUSAL_MESSAGES: Record<QuoteRefusal, string> = {
  DOWNGRADE: 'Moving to a smaller plan happens when the current term ends. Schedule it instead.',
  ALREADY_RENEWED: 'Your next term is already paid for.',
  CHANGE_PAID:
    'Your move to another plan is already paid for. You can change plans once it starts.',
  ALREADY_INCLUDED: 'Your current plan is free and already covers this one.',
  NOTHING_TO_PAY: "There's nothing to pay for this change. Contact Restro support to switch.",
};

export async function loadSubscription(
  repository: SubscriptionsRepository,
  restaurantId: string,
  tx?: Prisma.TransactionClient,
): Promise<SubscriptionRecord> {
  const sub = await repository.findByRestaurant(restaurantId, tx);
  if (!sub) throw new NotFoundException('This restaurant has no plan yet');
  return sub;
}

/** A withdrawn package can still be renewed by restaurants already on it or moving to it. */
export async function requirePackage(
  repository: SubscriptionsRepository,
  id: string,
  sub: SubscriptionRecord | null,
  tx?: Prisma.TransactionClient,
): Promise<PackageRecord> {
  const pkg = await repository.findPackage(id, tx);
  const held = sub !== null && (id === sub.package.id || id === sub.pendingPackageId);
  if (!pkg || (!pkg.isActive && !held)) throw new NotFoundException('Plan not found');
  return pkg;
}
