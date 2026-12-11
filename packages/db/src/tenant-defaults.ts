/**
 * Reference rows every restaurant must have. Signup provisioning, the onboarding finish and the dev
 * seeds all read these, so a tenant is never missing what the floor and billing code depends on.
 */

/** Lifecycle statuses the table/bill code addresses by code. Fixed for all restaurants. */
export const SYSTEM_TABLE_STATUSES = [
  { code: 'AVAILABLE', name: 'Available' },
  { code: 'RESERVED', name: 'Reserved' },
  { code: 'OCCUPIED', name: 'Occupied' },
  { code: 'NEEDS_CLEANING', name: 'Cleaning' },
] as const;

export type SystemTableStatusCode = (typeof SYSTEM_TABLE_STATUSES)[number]['code'];

export const BILL_CANCELLATION_REASONS = [
  { code: 'GUEST_REQUEST', name: 'Guest request' },
  { code: 'DUPLICATE_BILL', name: 'Duplicate bill' },
  { code: 'BILLING_ERROR', name: 'Billing error' },
  { code: 'ORDER_CHANGED', name: 'Order changed' },
  { code: 'OTHER', name: 'Other' },
] as const;

/** Waste reasons seeded per restaurant (REST-102). Prep trim is covered by the recipe buffer. */
export const WASTE_REASONS = [
  { name: 'Prep trim / peeling', coveredByBuffer: true },
  { name: 'Spill', coveredByBuffer: false },
  { name: 'Dropped / accident', coveredByBuffer: false },
  { name: 'Expired / spoiled', coveredByBuffer: false },
  { name: 'Overcooked / burnt', coveredByBuffer: false },
  { name: 'Guest return', coveredByBuffer: false },
  /** Pre-filled when a dish voided after cooking started is logged as waste (REST-115). */
  { name: 'Order voided', coveredByBuffer: false },
] as const;

/**
 * Void reasons seeded per restaurant (REST-115), per dialog. "Other" asks for text. Innocent
 * reasons are listed by Loss Detective as explanations, not as suspicious voids. `chargeIfPrepared`
 * presets "Guest still pays" when the kitchen had started the voided units (REST-151).
 */
export const VOID_REASONS = [
  {
    scope: 'ORDER',
    name: 'Guest left',
    requiresNote: false,
    usuallyInnocent: false,
    chargeIfPrepared: false,
    sortOrder: 0,
  },
  {
    scope: 'ORDER',
    name: 'Entered by mistake',
    requiresNote: false,
    usuallyInnocent: true,
    chargeIfPrepared: false,
    sortOrder: 1,
  },
  {
    scope: 'ORDER',
    name: 'Wrong table',
    requiresNote: false,
    usuallyInnocent: true,
    chargeIfPrepared: false,
    sortOrder: 2,
  },
  {
    scope: 'ORDER',
    name: 'Other',
    requiresNote: true,
    usuallyInnocent: false,
    chargeIfPrepared: false,
    sortOrder: 3,
  },
  {
    scope: 'ITEM',
    name: 'Guest changed mind',
    requiresNote: false,
    usuallyInnocent: false,
    chargeIfPrepared: true,
    sortOrder: 0,
  },
  {
    scope: 'ITEM',
    name: 'Wrong item entered',
    requiresNote: false,
    usuallyInnocent: true,
    chargeIfPrepared: false,
    sortOrder: 1,
  },
  {
    scope: 'ITEM',
    name: 'Taking too long',
    requiresNote: false,
    usuallyInnocent: false,
    chargeIfPrepared: false,
    sortOrder: 2,
  },
  {
    scope: 'ITEM',
    name: 'Other',
    requiresNote: true,
    usuallyInnocent: false,
    chargeIfPrepared: false,
    sortOrder: 3,
  },
] as const;

/** Service windows seeded per restaurant (REST-94), in minutes from local midnight. */
export const SERVICE_PERIODS = [
  { name: 'Lunch', startMinute: 660, endMinute: 960, sortOrder: 0 },
  { name: 'Evening', startMinute: 1080, endMinute: 1440, sortOrder: 1 },
] as const;
