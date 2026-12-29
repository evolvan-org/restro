import type { SubscriptionSummary } from '@rms/api-contract';
import type { Feature } from '@rms/entitlements';

import { useProfile } from '@/services/api/requests/profile';

type Features = {
  /** Whether the restaurant's package includes `feature`. `false` until the profile has loaded. */
  has: (feature: Feature) => boolean;
  /** Whether the package includes at least one of `features`. `false` until the profile has loaded. */
  hasAny: (features: readonly Feature[]) => boolean;
  isLoading: boolean;
  subscription: SubscriptionSummary | undefined;
};

/**
 * UI gating only: uses the feature modules the API resolved for the restaurant's subscription so
 * pages can hide what the plan doesn't include. Independent of roles: a control shows only when
 * both `usePermissions().can` and `has` pass. The API remains the source of enforcement.
 */
export default function useFeatures(): Features {
  const { data: profile, isPending } = useProfile();
  const included = profile?.features;

  return {
    has: (feature) => included?.includes(feature) ?? false,
    hasAny: (features) => features.some((f) => included?.includes(f) ?? false),
    isLoading: isPending,
    subscription: profile?.subscription ?? undefined,
  };
}
