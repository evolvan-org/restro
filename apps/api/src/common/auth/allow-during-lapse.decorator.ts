import { type CustomDecorator, SetMetadata } from '@nestjs/common';

export const ALLOW_DURING_LAPSE_KEY = 'allowDuringLapse';

/**
 * Marks routes that may still write while the restaurant's plan has lapsed: signing in, the
 * user's own profile, and paying for the plan. `JwtAuthGuard` answers every other write with 402
 * `SUBSCRIPTION_REQUIRED`; reads always work.
 */
export const AllowDuringLapse = (): CustomDecorator<string> =>
  SetMetadata(ALLOW_DURING_LAPSE_KEY, true);
