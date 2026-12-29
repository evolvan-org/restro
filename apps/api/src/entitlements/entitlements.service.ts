import { Injectable } from '@nestjs/common';
import type { PublicPackagesResponse } from '@rms/api-contract';
import { type Feature, resolveFeatures } from '@rms/entitlements';

import { featureNotInPlan } from '../common/auth/feature.guard';
import { subscriptionRequired } from '../common/auth/jwt-auth.guard';
import { planAccess } from '../common/auth/plan-access';
import {
  EntitlementsRepository,
  type PackageRecord,
  type RestaurantFeaturesRecord,
} from './entitlements.repository';

/**
 * Feature checks for paths with no authenticated actor (public QR guest routes, background sends).
 * Request paths use `FeatureGuard` with the features `JwtAuthGuard` already loaded.
 */
@Injectable()
export class EntitlementsService {
  constructor(private readonly repository: EntitlementsRepository) {}

  async getFeatures(restaurantId: string): Promise<Feature[]> {
    return featuresOf(await this.repository.findRestaurantFeatures(restaurantId));
  }

  async hasFeature(restaurantId: string, feature: Feature): Promise<boolean> {
    return (await this.getFeatures(restaurantId)).includes(feature);
  }

  /** Active packages, cheapest first, each with its resolved feature list. */
  async listPackages(): Promise<PublicPackagesResponse> {
    const packages = await this.repository.findActivePackages();
    return { data: packages.map(toPackageSummary) };
  }

  /** False once an ended trial or term has locked the restaurant. Like `JwtAuthGuard`, no subscription isn't a lapse. */
  async isActive(restaurantId: string): Promise<boolean> {
    const terms = await this.repository.findSubscriptionTerms(restaurantId);
    return !terms || planAccess(terms, new Date()).lock === 'NONE';
  }

  /** Throws the same 402 `SUBSCRIPTION_REQUIRED` as `JwtAuthGuard`; `message` suits the reader. */
  async assertActive(restaurantId: string, message?: string): Promise<void> {
    if (!(await this.isActive(restaurantId))) throw subscriptionRequired(message);
  }

  /** Throws the same 403 `FEATURE_NOT_IN_PLAN` as `FeatureGuard`. */
  async assertFeature(restaurantId: string, feature: Feature): Promise<void> {
    const record = await this.repository.findRestaurantFeatures(restaurantId);
    if (featuresOf(record).includes(feature)) return;
    throw featureNotInPlan(feature, record?.subscription?.package.name ?? null);
  }
}

/** No restaurant or no subscription row resolves to no features. */
function featuresOf(record: RestaurantFeaturesRecord | null): Feature[] {
  if (!record?.subscription) return [];
  return resolveFeatures({
    isAllAccess: record.subscription.package.isAllAccess,
    keys: record.entitlements.map((entitlement) => entitlement.featureKey),
  });
}

function toPackageSummary({
  features,
  ...pkg
}: PackageRecord): PublicPackagesResponse['data'][number] {
  return {
    ...pkg,
    features: resolveFeatures({
      isAllAccess: pkg.isAllAccess,
      keys: features.map((feature) => feature.featureKey),
    }),
  };
}
