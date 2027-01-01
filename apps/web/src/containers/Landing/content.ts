/**
 * Static copy and sample data for the marketing landing page (REST-100). Everything here is
 * illustrative product imagery, not live data.
 */

/** Lucide-style stroke icon paths (24×24 viewBox). */
export const ICON = {
  sparkles:
    'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z',
  users:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 6v6l4 2',
  calendar:
    'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  alert:
    'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h16.9a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0ZM12 9v4M12 17h.01',
  mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM22 6l-10 7L2 6',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  qr: 'M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h2v2h-2zM19 19h2v2h-2zM15 19h2M19 15h2',
  chef: 'M17 21a1 1 0 0 0 1-1v-5.35c0-.457.316-.844.727-1.041a4 4 0 0 0-2.134-7.589 5 5 0 0 0-9.186 0 4 4 0 0 0-2.134 7.588c.411.198.727.585.727 1.041V20a1 1 0 0 0 1 1ZM6 17h12',
  card: 'M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM2 10h20',
  package: 'M21 8l-9-5-9 5v8l9 5 9-5V8ZM3 8l9 5 9-5M12 13v8',
  wine: 'M8 22h8M7 10h10M12 15v7M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-8H9c-1.5 4-2 6-2 8a5 5 0 0 0 5 5Z',
  truck:
    'M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2M15 18H9M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62L18.3 9.38a1 1 0 0 0-.78-.38H14M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  percent:
    'M19 5 5 19M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM17.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  star: 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z',
  shield:
    'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
  receipt:
    'M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1ZM8 8h8M8 12h8M8 16h5',
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  camera:
    'M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3ZM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3',
  check: 'M20 6 9 17l-5-5',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
  trash: 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
  arrowRight: 'M5 12h14M12 5l7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M18 6 6 18M6 6l12 12',
} as const;

export type IconName = keyof typeof ICON;

export const CONTACT_EMAIL = 'support@evolvan.com';
export const SIGN_IN_HREF = '/auth/login';
export const BOOK_DEMO_HREF = '/book-demo';
export const FREE_TRIAL_HREF = '/auth/register';

export const NAV_LINKS = [
  { href: '#floor', label: 'Floor board' },
  { href: '#ai-live', label: 'Restro AI' },
  { href: '#platform', label: 'Platform' },
  { href: '#contact', label: 'Plans' },
] as const;

export const ROTATING_PHRASES = [
  'best table to seat.',
  'dish that will run late.',
  "stock that's going missing.",
  "margin you're losing.",
  // repeat of the first so the loop wraps seamlessly
  'best table to seat.',
] as const;

export type TileStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'NEEDS_CLEANING';

export interface AskTile {
  no: string;
  cap: number;
  status: TileStatus;
  st: string;
  time: string;
  sub: string;
  selected?: boolean;
  attention?: boolean;
}

export const ASK_TILES: readonly AskTile[] = [
  {
    no: 'T7',
    cap: 4,
    status: 'NEEDS_CLEANING',
    st: 'Needs cleaning',
    time: '0:06',
    sub: '~4 min left',
    selected: true,
  },
  {
    no: 'T4',
    cap: 6,
    status: 'OCCUPIED',
    st: 'Occupied',
    time: '1:38',
    sub: 'Bill ready',
    attention: true,
  },
];

export const LEGEND = [
  { label: 'Available', color: '#22c55e', count: 4 },
  { label: 'Occupied', color: '#64748b', count: 7 },
  { label: 'Reserved', color: '#3b82f6', count: 3 },
  { label: 'Needs cleaning', color: '#ef4444', count: 1 },
] as const;

export const BOARD_CHIPS = [
  { label: 'Available', color: '#22c55e', count: 3 },
  { label: 'Occupied', color: '#64748b', count: 6 },
  { label: 'Reserved', color: '#3b82f6', count: 2 },
  { label: 'Needs cleaning', color: '#ef4444', count: 1 },
] as const;

type BoardFlag = 'att' | 'ready' | undefined;

export interface BoardTile {
  no: string;
  cap: number;
  /** `CYCLE` = the tile that animates from Needs cleaning to Available. */
  status: Exclude<TileStatus, 'NEEDS_CLEANING'> | 'CYCLE';
  time: string;
  sub: string;
  initials: string;
  flag?: BoardFlag;
}

export const BOARD: readonly BoardTile[] = [
  { no: 'T1', cap: 2, status: 'OCCUPIED', time: '0:42', sub: 'Ravi', initials: 'RK' },
  { no: 'T2', cap: 4, status: 'AVAILABLE', time: '', sub: 'Free', initials: '' },
  { no: 'T3', cap: 4, status: 'OCCUPIED', time: '0:18', sub: 'Anil', initials: 'AS' },
  { no: 'T4', cap: 6, status: 'OCCUPIED', time: '1:38', sub: 'Ravi', initials: 'RK', flag: 'att' },
  { no: 'T5', cap: 2, status: 'RESERVED', time: '8:00 PM', sub: 'Kapoor ×2', initials: '' },
  {
    no: 'T6',
    cap: 4,
    status: 'OCCUPIED',
    time: '0:55',
    sub: 'Meera',
    initials: 'MJ',
    flag: 'ready',
  },
  { no: 'T7', cap: 4, status: 'CYCLE', time: '0:06', sub: 'Free soon', initials: '' },
  { no: 'T8', cap: 8, status: 'OCCUPIED', time: '1:05', sub: 'Anil', initials: 'AS' },
  { no: 'T9', cap: 4, status: 'AVAILABLE', time: '', sub: 'Free', initials: '' },
  { no: 'T10', cap: 2, status: 'OCCUPIED', time: '0:31', sub: 'Meera', initials: 'MJ' },
  {
    no: 'T11',
    cap: 6,
    status: 'RESERVED',
    time: '7:45 PM',
    sub: 'Mehta ×6',
    initials: '',
    flag: 'att',
  },
  { no: 'T12', cap: 4, status: 'AVAILABLE', time: '', sub: 'Free', initials: '' },
];

export const STATUS_LABEL: Record<Exclude<TileStatus, 'NEEDS_CLEANING'>, string> = {
  OCCUPIED: 'Occupied',
  AVAILABLE: 'Available',
  RESERVED: 'Reserved',
};

export const QUESTIONS = [
  'What should we prep for Saturday?',
  'Where should we buy paneer?',
  'Why is food cost up?',
  'Which dishes should we push or drop?',
  'Who should work Friday?',
] as const;

const WEEK_HEIGHTS = [52, 48, 55, 61, 78, 96, 70];
export const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, n) => ({
  d,
  h: `${WEEK_HEIGHTS[n] ?? 50}%`,
  hi: n === 5,
  delay: `${n * 0.08}s`,
}));

export const VENDORS = [
  {
    n: 'Fresh Farms',
    w: '92%',
    c: '#22c55e',
    rate: '₹312/kg',
    tag: 'Recommended',
    tone: 'green',
  },
  {
    n: 'Dairy Direct',
    w: '74%',
    c: '#3b82f6',
    rate: '₹326/kg',
    tag: 'On time 96%',
    tone: 'blue',
  },
  {
    n: 'City Wholesale',
    w: '48%',
    c: '#f59e0b',
    rate: '₹341/kg',
    tag: '+8% next wk',
    tone: 'amber',
  },
] as const;

export const MARGINS = [
  { dish: 'Paneer tikka', fc: '36%', w: '90%', c: '#ef4444' },
  { dish: 'Shahi paneer', fc: '33%', w: '80%', c: '#f59e0b' },
  { dish: 'Malai kofta', fc: '31%', w: '74%', c: '#f59e0b' },
] as const;

export const ROSTER = [
  { ini: 'RK', n: 'Ravi K.', role: 'Captain', sec: 'Main hall · 6 tables', t: '6–11 pm' },
  { ini: 'AS', n: 'Anil S.', role: 'Captain', sec: 'Main hall · 6 tables', t: '6–11 pm' },
  { ini: 'MJ', n: 'Meera J.', role: 'Captain', sec: 'Terrace · 5 tables', t: '7–11 pm' },
  { ini: 'DP', n: 'Dev P.', role: 'Bartender', sec: 'Bar', t: '6 pm–12' },
] as const;

export const MODULES: readonly { icon: IconName; t: string; e: string }[] = [
  {
    icon: 'grid',
    t: 'Tables & reservations',
    e: 'Online, phone and walk-in bookings, live floor plan, no-show tracking',
  },
  {
    icon: 'qr',
    t: 'Captain app & QR',
    e: 'Mobile ordering, table QR orders approved by captains',
  },
  {
    icon: 'chef',
    t: 'Kitchen & bar KOT',
    e: 'Separate screens, station routing, prep timers, ready alerts',
  },
  {
    icon: 'card',
    t: 'Billing & POS',
    e: 'UPI, card, cash, wallet; split and merge bills; GST bills on WhatsApp',
  },
  {
    icon: 'package',
    t: 'Store & inventory',
    e: 'Batch and expiry tracking, photo waste log, first-in-first-out deduction',
  },
  {
    icon: 'wine',
    t: 'Bar & liquor',
    e: 'Peg-wise stock, spillage limits, bartender accountability, bar closing',
  },
  {
    icon: 'truck',
    t: 'Vendors & purchasing',
    e: 'Purchase orders, rate history, invoice scan, returns',
  },
  {
    icon: 'percent',
    t: 'Food cost',
    e: 'AI-drafted recipes, invoice-based costing, margin alerts',
  },
  {
    icon: 'star',
    t: 'Loyalty & delivery',
    e: 'Points, memberships, Zomato and Swiggy in one queue',
  },
];

export const TRUST: readonly { icon: IconName; n: string; p: string }[] = [
  {
    icon: 'shield',
    n: 'Every role, the right access',
    p: 'Owner to housekeeping. Discounts, voids and stock changes are approved and logged.',
  },
  {
    icon: 'receipt',
    n: 'GST-ready from day one',
    p: 'CGST, SGST and IGST, food and liquor tax, sequential bills, e-invoice ready.',
  },
  {
    icon: 'chat',
    n: 'WhatsApp, built in',
    p: 'Confirmations, reminders, and bills with loyalty points.',
  },
];

export const MARQUEE = [
  'Tables & reservations',
  'Captain app',
  'QR ordering',
  'Kitchen & bar KOT',
  'Dispatch',
  'POS & GST billing',
  'Inventory',
  'Bar & peg tracking',
  'Vendors & purchasing',
  'Food costing',
  'Menu from photo',
  'Loss Detective',
  'Photo waste log',
  'Loyalty & membership',
  'WhatsApp',
  'Zomato & Swiggy',
  'Offline mode',
] as const;
