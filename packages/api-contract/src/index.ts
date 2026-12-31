/**
 * @rms/api-contract — the shared contract between API and web.
 * Zod schemas are the single source of truth; TypeScript types are inferred
 * from them so the client and server can never drift.
 */

export * from './common';
export * from './notifications';
export * from './dining-sections';
export * from './status';
export * from './auth';
export * from './profile';
export * from './roles';
export * from './staff';
export * from './tables';
export * from './user-fields';
export * from './phone-verification';
export * from './restaurant-settings';
export * from './reservations';
export * from './menu-categories';
export * from './stock-items';
export * from './inventory';
export * from './menu-items';
export * from './menu-history';
export * from './menu-customizations';
export * from './serving-types';
export * from './orders';
export * from './order-selections';
export * from './manager-approval';
export * from './bills';
export * from './day-closing';
export * from './bill-cancellation-reasons';
export * from './bill-summary';
export * from './dashboard';
export * from './reports';
export * from './onboarding';
export * from './ai-scans';
export * from './costing';
export * from './supplier-prices';
export * from './liquor-pegs';
export * from './ingredient-matching';
export * from './margins';
export * from './qr-ordering';
export * from './waste';
export * from './voids';
export * from './loss';
export * from './loss-detective';
export * from './stock-counts';
export * from './whatsapp';
export * from './qr-feedback';
export * from './demo-request';
export * from './table-moves';
export * from './guest-statistics';

export * from './preparation';

export * from './operating-tasks';

export * from './authenticator';
export * from './thermal-printing';
export * from './assistant';
export * from './razorpay';
export * from './packages';
export * from './subscription';
export * from './admin';
