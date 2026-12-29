import { ALL_PERMISSIONS, Permission } from './permissions';
import { Role } from './roles';

/**
 * Role → permission mapping. This is the authoritative policy consulted by
 * the API's authorization guard and mirrored by the web app for UI gating.
 *
 * OWNER holds every permission except `table:be-captain`; MANAGER also lacks `user:delete`,
 * `onboarding:manage` (guided setup belongs to the owner alone), `waste:settings` and
 * `subscription:manage` (choosing the plan; managers can still see and pay its invoices).
 * `be-captain` is an eligibility marker held only by CAPTAIN, so the staff escalation check
 * ignores it (see `ELIGIBILITY_ONLY_PERMISSIONS`) and a manager can still assign the CAPTAIN role.
 *
 * Every role must include `dashboard:read` so it can reach the landing page; a
 * role without it would be redirected to /forbidden on login.
 */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  [Role.OWNER]: ALL_PERMISSIONS.filter((permission) => permission !== Permission.TABLE_BE_CAPTAIN),
  [Role.MANAGER]: ALL_PERMISSIONS.filter(
    (permission) =>
      permission !== Permission.USER_DELETE &&
      permission !== Permission.ONBOARDING_MANAGE &&
      permission !== Permission.TABLE_BE_CAPTAIN &&
      permission !== Permission.WASTE_SETTINGS &&
      permission !== Permission.SUBSCRIPTION_MANAGE,
  ),
  [Role.CAPTAIN]: [
    Permission.DASHBOARD_READ,
    Permission.MENU_READ,
    Permission.FLOOR_READ,
    Permission.TABLE_UPDATE_STATUS,
    Permission.RESERVATION_READ,
    Permission.RESERVATION_WRITE,
    Permission.RESERVATION_ASSIGN_TABLE,
    Permission.TABLE_BE_CAPTAIN,
    Permission.ORDER_READ,
    Permission.ORDER_WRITE,
    Permission.ORDER_UPDATE,
    Permission.ORDER_VOID,
    Permission.KOT_READ,
    Permission.KOT_DISPATCH,
    Permission.BILL_READ,
    Permission.BILL_GENERATE,
    Permission.PAYMENT_READ,
    Permission.PAYMENT_WRITE,
    Permission.QR_ORDER_READ,
    Permission.QR_ORDER_APPROVE,
    Permission.WASTE_LOG,
  ],
  [Role.RECEPTION]: [
    Permission.DASHBOARD_READ,
    Permission.MENU_READ,
    Permission.FLOOR_READ,
    Permission.TABLE_UPDATE_STATUS,
    Permission.RESERVATION_READ,
    Permission.RESERVATION_WRITE,
    Permission.RESERVATION_ASSIGN_TABLE,
    Permission.ORDER_READ,
    Permission.BILL_READ,
    Permission.BILL_GENERATE,
    Permission.BILL_UPDATE,
    Permission.PAYMENT_READ,
    Permission.PAYMENT_WRITE,
    Permission.WASTE_LOG,
  ],
  [Role.KITCHEN_STAFF]: [
    Permission.DASHBOARD_READ,
    Permission.MENU_READ,
    Permission.ORDER_READ,
    Permission.KOT_READ,
    Permission.KOT_WRITE,
    Permission.KOT_UPDATE_STATUS,
    Permission.WASTE_LOG,
  ],
  [Role.BAR_STAFF]: [
    Permission.DASHBOARD_READ,
    Permission.MENU_READ,
    Permission.ORDER_READ,
    Permission.KOT_READ,
    Permission.KOT_WRITE,
    Permission.KOT_UPDATE_STATUS,
    Permission.WASTE_LOG,
  ],
};

/** Permissions that mark eligibility for a duty rather than authority; exempt from escalation checks. */
export const ELIGIBILITY_ONLY_PERMISSIONS: readonly Permission[] = [Permission.TABLE_BE_CAPTAIN];

/** Returns true if the given role is granted the given permission. */
export function roleHasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

/** Returns true if the role satisfies every required permission. */
export function roleHasAll(role: Role, required: readonly Permission[]): boolean {
  return required.every((p) => roleHasPermission(role, p));
}

/** Returns true if the role satisfies at least one of the required permissions. */
export function roleHasAny(role: Role, required: readonly Permission[]): boolean {
  return required.some((p) => roleHasPermission(role, p));
}
