/**
 * Catalog of gated add-on feature modules. Core operations (floor, reservations,
 * orders/KOT, billing, menu, guests, roles/staff) are always on and are not keys.
 */
export const Feature = {
  QR_ORDERING: 'qr-ordering',
  ONLINE_PAYMENTS: 'online-payments',
  THERMAL_PRINTING: 'thermal-printing',
  INVENTORY: 'inventory',
  MARGINS: 'margins',
  WASTE: 'waste',
  OPERATING_TASKS: 'operating-tasks',
  WORKFORCE: 'workforce',
  WHATSAPP: 'whatsapp',
  ADVANCED_REPORTS: 'advanced-reports',
  AI_SCANS: 'ai-scans',
  AI_ASSISTANT: 'ai-assistant',
  LOSS_DETECTIVE: 'loss-detective',
  FOOD_INCIDENTS: 'food-incidents',
  VOID_CONTROLS: 'void-controls',
} as const;

export type Feature = (typeof Feature)[keyof typeof Feature];

export const ALL_FEATURES: readonly Feature[] = Object.values(Feature);

const FEATURE_SET: ReadonlySet<string> = new Set(ALL_FEATURES);

export function isFeature(value: string): value is Feature {
  return FEATURE_SET.has(value);
}

/** Core modules always included in every package (counted in "7 of 22"). */
export const CORE_MODULES: readonly string[] = [
  'Floor board and tables',
  'Reservations',
  'Orders and KOT',
  'Billing',
  'Menu',
  'Guests',
  'Roles and staff',
];
