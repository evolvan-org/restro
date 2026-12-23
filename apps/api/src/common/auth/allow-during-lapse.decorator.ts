import { type CustomDecorator, SetMetadata } from '@nestjs/common';

export const ALLOW_DURING_LAPSE_KEY = 'allowDuringLapse';

/**
 * Marks routes that still work while the restaurant's plan has lapsed: signing in, the user's own
 * profile, and choosing and paying for a plan. `JwtAuthGuard` answers everything else with 402
 * `SUBSCRIPTION_REQUIRED` (only writes while `fullLockAt` is ahead).
 */
export const AllowDuringLapse = (): CustomDecorator<string> =>
  SetMetadata(ALLOW_DURING_LAPSE_KEY, true);
