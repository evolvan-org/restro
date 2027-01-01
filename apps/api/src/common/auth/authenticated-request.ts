import type { SubscriptionSummary } from '@rms/api-contract';
import type { Feature } from '@rms/entitlements';
import type { Permission } from '@rms/permissions';
import type { Request } from 'express';

export type AuthenticatedRequest = Request & {
  auth: {
    userId: string;
    authVersion: number;
  };
  actor?: Actor;
};

/** The caller as loaded by `JwtAuthGuard`: active, with the role's access resolved from the database. */
export type Actor = {
  userId: string;
  restaurantId: string;
  roleId: string;
  role: string;
  isOwner: boolean;
  /** Granted keys from `role_permissions`; Owners hold none and bypass via `isOwner`. */
  permissions: readonly Permission[];
  emailVerifiedAt: Date | null;
  /** Modules in the restaurant's package; Owners get no bypass (a role doesn't buy a plan). */
  features: readonly Feature[];
  /** Null only if the restaurant has no subscription row (then `features` is empty). */
  subscription: SubscriptionSummary | null;
};

export type AuthorizedRequest = AuthenticatedRequest & {
  actor: Actor;
};
