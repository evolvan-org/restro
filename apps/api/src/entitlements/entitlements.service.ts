import { Injectable } from '@nestjs/common';
import { type Feature, resolveFeatures } from '@rms/entitlements';

import { featureNotInPlan } from '../common/auth/feature.guard';
import { EntitlementsRepository, type RestaurantFeaturesRecord } from './entitlements.repository';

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
