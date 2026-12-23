import type { SubscriptionMandateStatus } from '@rms/db';

/** Auto-debit is on. At most one mandate per restaurant is in one of these. */
export const LIVE_MANDATE_STATUSES = [
  'AUTHENTICATED',
  'ACTIVE',
  'PENDING',
] as const satisfies readonly SubscriptionMandateStatus[];

/** Approved and not over: a halted one can still come back if the owner changes their card. */
export const APPROVED_MANDATE_STATUSES = [
  ...LIVE_MANDATE_STATUSES,
  'HALTED',
] as const satisfies readonly SubscriptionMandateStatus[];

export function isLiveMandate(status: SubscriptionMandateStatus): boolean {
  return (LIVE_MANDATE_STATUSES as readonly string[]).includes(status);
}

export function isApprovedMandate(status: SubscriptionMandateStatus): boolean {
  return (APPROVED_MANDATE_STATUSES as readonly string[]).includes(status);
}
