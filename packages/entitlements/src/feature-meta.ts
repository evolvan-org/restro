import { Feature } from './features';

export type FeatureGroup =
  | 'Ordering and payments'
  | 'Stock and costs'
  | 'People'
  | 'Messaging and reports'
  | 'AI'
  | 'Loss control';

export interface FeatureMeta {
  label: string;
  description: string;
  group: FeatureGroup;
}

/** Display metadata for admin editors and upgrade prompts (design spec section 2.5). */
export const FEATURE_META: Record<Feature, FeatureMeta> = {
  [Feature.QR_ORDERING]: {
    label: 'QR ordering',
    description: 'Guests scan a table QR code to browse the menu and place orders.',
    group: 'Ordering and payments',
  },
  [Feature.ONLINE_PAYMENTS]: {
    label: 'Online payments',
    description: 'Collect bill payments online with Razorpay.',
    group: 'Ordering and payments',
  },
  [Feature.THERMAL_PRINTING]: {
    label: 'Thermal printing',
    description: 'Print KOTs and bills straight to thermal printers.',
    group: 'Ordering and payments',
  },
  [Feature.INVENTORY]: {
    label: 'Stock and inventory',
    description: 'Track stock items, purchases and counts.',
    group: 'Stock and costs',
  },
  [Feature.MARGINS]: {
    label: 'Margins',
    description: 'See recipe costs and the margin on every dish.',
    group: 'Stock and costs',
  },
  [Feature.WASTE]: {
    label: 'Waste',
    description: 'Log wastage and see what it costs you.',
    group: 'Stock and costs',
  },
  [Feature.OPERATING_TASKS]: {
    label: 'Operating checks',
    description: 'Opening, closing and hygiene checklists for your team.',
    group: 'Stock and costs',
  },
  [Feature.WORKFORCE]: {
    label: 'Workforce',
    description: 'Shifts, attendance and staff scheduling.',
    group: 'People',
  },
  [Feature.WHATSAPP]: {
    label: 'WhatsApp messaging',
    description: 'Send confirmations, bills and updates to guests on WhatsApp.',
    group: 'Messaging and reports',
  },
  [Feature.ADVANCED_REPORTS]: {
    label: 'Advanced reports',
    description: 'Deeper sales, item and guest reports beyond the daily summaries.',
    group: 'Messaging and reports',
  },
  [Feature.AI_SCANS]: {
    label: 'Photo scans',
    description: 'Snap invoices and menus to fill in data automatically.',
    group: 'AI',
  },
  [Feature.AI_ASSISTANT]: {
    label: 'Chotu assistant',
    description: 'Ask questions about your restaurant in plain language.',
    group: 'AI',
  },
  [Feature.LOSS_DETECTIVE]: {
    label: 'Loss Detective',
    description: 'Spot suspicious voids, discounts and stock gaps.',
    group: 'Loss control',
  },
  [Feature.FOOD_INCIDENTS]: {
    label: 'Food incidents',
    description: 'Record and follow up on food complaints and incidents.',
    group: 'Loss control',
  },
  [Feature.VOID_CONTROLS]: {
    label: 'Void controls',
    description: 'Require approval and reasons for voids and cancellations.',
    group: 'Loss control',
  },
};
