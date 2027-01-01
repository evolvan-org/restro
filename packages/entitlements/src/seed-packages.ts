import { Feature } from './features';

export type SeedPackageKey = 'silver' | 'gold' | 'platinum' | 'diamond';

export interface SeedPackage {
  key: SeedPackageKey;
  name: string;
  description: string;
  sortOrder: number;
  /** Ex-GST, integer paise. */
  monthlyPricePaise: number;
  /** Ex-GST, integer paise (10 x monthly). */
  annualPricePaise: number;
  isAllAccess: boolean;
  features: readonly Feature[];
}

const GOLD_FEATURES: readonly Feature[] = [
  Feature.QR_ORDERING,
  Feature.ONLINE_PAYMENTS,
  Feature.THERMAL_PRINTING,
  Feature.INVENTORY,
  Feature.MARGINS,
  Feature.WASTE,
  Feature.OPERATING_TASKS,
  Feature.WORKFORCE,
];

const PLATINUM_FEATURES: readonly Feature[] = [
  ...GOLD_FEATURES,
  Feature.WHATSAPP,
  // Reserved: nothing is gated by ADVANCED_REPORTS yet.
  Feature.ADVANCED_REPORTS,
  Feature.AI_SCANS,
  Feature.AI_ASSISTANT,
];

/** Default package catalog. Mirrored by the `packages_and_entitlements` migration. */
export const SEED_PACKAGES: readonly SeedPackage[] = [
  {
    key: 'silver',
    name: 'Silver',
    description: 'Core operations for a single restaurant.',
    sortOrder: 1,
    monthlyPricePaise: 79_900,
    annualPricePaise: 799_000,
    isAllAccess: false,
    features: [],
  },
  {
    key: 'gold',
    name: 'Gold',
    description: 'Adds QR ordering, payments, printing, stock and workforce.',
    sortOrder: 2,
    monthlyPricePaise: 149_900,
    annualPricePaise: 1_499_000,
    isAllAccess: false,
    features: GOLD_FEATURES,
  },
  {
    key: 'platinum',
    name: 'Platinum',
    description: 'Adds WhatsApp, advanced reports and AI tools.',
    sortOrder: 3,
    monthlyPricePaise: 249_900,
    annualPricePaise: 2_499_000,
    isAllAccess: false,
    features: PLATINUM_FEATURES,
  },
  {
    key: 'diamond',
    name: 'Diamond',
    description: 'Everything, including loss control and every future module.',
    sortOrder: 4,
    monthlyPricePaise: 399_900,
    annualPricePaise: 3_999_000,
    isAllAccess: true,
    features: [],
  },
];
