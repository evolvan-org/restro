import { Feature } from '@rms/entitlements';

import { usePackages } from '@/services/api/requests/packages';
import { useSubscription } from '@/services/api/requests/subscription';

/**
 * Whether the chosen plan has the inventory module; undefined while loading. Read from the plan, not
 * the profile, so it is right as soon as the plan is switched.
 */
export default function usePlanHasInventory(): boolean | undefined {
  const packageId = useSubscription().data?.package.id;
  const plan = usePackages().data?.data.find((pkg) => pkg.id === packageId);
  return plan?.features.includes(Feature.INVENTORY);
}
