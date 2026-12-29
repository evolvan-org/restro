import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AdminEntitlementChange,
  AdminRestaurantDetail,
  AdminSubscriptionChange,
} from '@rms/api-contract';
import type { Prisma } from '@rms/db';
import { FEATURE_META, isPendingChangePaid } from '@rms/entitlements';

import { EntitlementsRepository } from '../../entitlements/entitlements.repository';
import { graceAfter } from '../../subscriptions/subscription-settlement';
import { AdminAuditRepository } from '../audit/admin-audit.repository';
import type { AdminActor } from '../auth/admin-request';
import { AdminRestaurantsService } from '../restaurants/admin-restaurants.service';
import {
  AdminSubscriptionsRepository,
  type RestaurantPlanRecord,
  type SubscriptionRecord,
} from './admin-subscriptions.repository';
import { extend, periodEndFor, runningEnd } from './subscription-change';

/** Plan overrides by the Restro team. Each one and its audit row are saved in one transaction. */
@Injectable()
export class AdminSubscriptionsService {
  constructor(
    private readonly repository: AdminSubscriptionsRepository,
    private readonly entitlements: EntitlementsRepository,
    private readonly audit: AdminAuditRepository,
    private readonly restaurants: AdminRestaurantsService,
  ) {}

  async changeSubscription(
    admin: AdminActor,
    restaurantId: string,
    input: AdminSubscriptionChange,
  ): Promise<AdminRestaurantDetail> {
    await this.repository.transaction(async (tx) => {
      const { subscription } = await this.lockPlan(tx, restaurantId);
      if (input.extendTrialDays !== undefined) {
        await this.extendAccess(tx, admin, restaurantId, subscription, input);
      } else {
        await this.changePackage(tx, admin, restaurantId, subscription, input);
      }
    });
    return this.restaurants.get(restaurantId);
  }

  async changeEntitlement(
    admin: AdminActor,
    restaurantId: string,
    input: AdminEntitlementChange,
  ): Promise<AdminRestaurantDetail> {
    const { featureKey, enabled, reason } = input;
    const { label } = FEATURE_META[featureKey];

    await this.repository.transaction(async (tx) => {
      const { subscription, entitlements } = await this.lockPlan(tx, restaurantId);
      if (!subscription) throw noSubscription();
      const source = entitlements.find((row) => row.featureKey === featureKey)?.source ?? null;

      if (enabled) {
        if (source === 'GRANT') throw new ConflictException(`${label} is already granted`);
        await this.repository.grantFeature(tx, restaurantId, featureKey);
      } else {
        if (subscription.package.isAllAccess) {
          throw new ConflictException(
            `${subscription.package.name} includes every module, so ${label} can't be revoked`,
          );
        }
        if (!source) throw new ConflictException(`This restaurant doesn't have ${label}`);
        await this.repository.revokeFeature(tx, restaurantId, featureKey);
      }
      await this.audit.append(tx, {
        adminId: admin.id,
        restaurantId,
        action: enabled ? 'ENTITLEMENT_GRANTED' : 'ENTITLEMENT_REVOKED',
        reason,
        before: { featureKey, source },
        after: { featureKey, source: enabled ? 'GRANT' : null },
      });
    });
    return this.restaurants.get(restaurantId);
  }

  private async lockPlan(
    tx: Prisma.TransactionClient,
    restaurantId: string,
  ): Promise<RestaurantPlanRecord> {
    const plan = await this.repository.findPlanForUpdate(tx, restaurantId);
    if (!plan) throw new NotFoundException('Restaurant not found');
    return plan;
  }

  private async changePackage(
    tx: Prisma.TransactionClient,
    admin: AdminActor,
    restaurantId: string,
    current: SubscriptionRecord | null,
    input: AdminSubscriptionChange,
  ): Promise<void> {
    const { packageId, interval, reason, effective = 'NOW' } = input;
    if (!packageId || !interval) {
      throw new BadRequestException('Choose a package and a billing term');
    }
    const pkg = await this.repository.findPackage(tx, packageId);
    if (!pkg) throw new NotFoundException('Package not found');

    // It would keep charging for, and renewing, the package the restaurant is moved off.
    await this.repository.cancelMandates(tx, restaurantId);
    const now = new Date();
    // A restaurant still in setup has nothing left to pick, and can't finish until this is set.
    const planChosenAt = current?.planChosenAt ?? now;
    const entry = {
      adminId: admin.id,
      restaurantId,
      packageId,
      action: 'SUBSCRIPTION_CHANGED' as const,
      reason,
      ...(current && { before: auditTerms(current) }),
    };

    if (effective === 'TERM_END') {
      const changeAt = current && runningEnd(current, now);
      if (!changeAt) {
        throw new ConflictException(
          "This restaurant's plan has no upcoming end date. Change the package now instead.",
        );
      }
      await this.repository.updateSubscription(tx, restaurantId, {
        pendingPackageId: packageId,
        pendingChangeAt: changeAt,
        graceUntil: null,
        planChosenAt,
      });
      await this.audit.append(tx, {
        ...entry,
        after: {
          effective,
          packageKey: pkg.key,
          packageName: pkg.name,
          interval,
          pendingChangeAt: changeAt.toISOString(),
        },
      });
      return;
    }

    const currentPeriodEnd = periodEndFor(input.currentPeriodEnd, current, interval, now);
    if (currentPeriodEnd && currentPeriodEnd <= now) {
      throw new BadRequestException('The end date must be in the future');
    }
    const pricePaise = interval === 'ANNUAL' ? pkg.annualPricePaise : pkg.monthlyPricePaise;
    await this.repository.replaceSubscription(tx, restaurantId, {
      packageId,
      status: 'ACTIVE',
      interval,
      pricePaise,
      trialEndsAt: null,
      currentPeriodStart: now,
      currentPeriodEnd,
      graceUntil: null,
      pendingPackageId: null,
      pendingChangeAt: null,
      planChosenAt,
    });
    await this.entitlements.applyPackageSnapshot(tx, restaurantId, packageId);
    await this.audit.append(tx, {
      ...entry,
      after: {
        effective,
        packageKey: pkg.key,
        packageName: pkg.name,
        status: 'ACTIVE',
        interval,
        pricePaise,
        currentPeriodEnd: currentPeriodEnd?.toISOString() ?? null,
      },
    });
  }

  private async extendAccess(
    tx: Prisma.TransactionClient,
    admin: AdminActor,
    restaurantId: string,
    current: SubscriptionRecord | null,
    { extendTrialDays: days = 0, reason }: AdminSubscriptionChange,
  ): Promise<void> {
    if (!current) throw noSubscription();
    const extension = extend(current, days, new Date());
    if (!extension) {
      throw new ConflictException("This restaurant's plan has no end date to extend");
    }
    const end =
      extension.status === 'TRIALING' ? extension.trialEndsAt : extension.currentPeriodEnd;
    await this.repository.updateSubscription(tx, restaurantId, {
      ...extension,
      ...(current.graceUntil && { graceUntil: graceAfter(end) }),
      // A package change waiting for the term to end moves with the end date. One that is already
      // paid for (REST-171) keeps its date: the extra days go on the end of the paid term.
      ...(current.pendingPackage &&
        !isPendingChangePaid({ ...current, pendingPackageId: current.pendingPackage.key }) && {
          pendingChangeAt: end,
        }),
    });
    await this.audit.append(tx, {
      adminId: admin.id,
      restaurantId,
      action: 'TRIAL_EXTENDED',
      reason,
      before: auditTerms(current),
      after: { days, status: extension.status, endsAt: end.toISOString() },
    });
  }
}

function noSubscription(): ConflictException {
  return new ConflictException('This restaurant has no subscription. Give it a package first.');
}

function auditTerms(sub: SubscriptionRecord): Prisma.InputJsonObject {
  return {
    packageKey: sub.package.key,
    packageName: sub.package.name,
    status: sub.status,
    interval: sub.interval,
    pricePaise: sub.pricePaise,
    trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
    currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
    pendingPackageKey: sub.pendingPackage?.key ?? null,
    pendingChangeAt: sub.pendingChangeAt?.toISOString() ?? null,
  };
}
