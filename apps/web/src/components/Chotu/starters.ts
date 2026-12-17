import { Permission } from '@rms/permissions';

export type Starter = {
  question: string;
  permission: Permission;
  level: 'simple' | 'complex';
  /** Always offered (when allowed); the others rotate between new chats. */
  pinned?: boolean;
};

/**
 * Questions offered on a new chat. Every one is something Chotu answers from its data sets (see
 * assistant/tools). A few stay put so the screen is familiar; the rest rotate.
 */
export const STARTERS: readonly Starter[] = [
  // ─── Sales and dishes ───────────────────────────────────────────────────
  {
    question: 'How are sales today?',
    permission: Permission.REPORT_READ,
    level: 'simple',
    pinned: true,
  },
  { question: 'Top 5 dishes this month', permission: Permission.REPORT_READ, level: 'simple' },
  {
    question: 'Which table contributed the most revenue this month?',
    permission: Permission.REPORT_READ,
    level: 'simple',
  },
  {
    question: 'How much came in by cash, card and UPI this week?',
    permission: Permission.REPORT_READ,
    level: 'simple',
  },
  {
    question: 'Which day of the week is our busiest?',
    permission: Permission.REPORT_READ,
    level: 'simple',
  },
  {
    question: 'Which dishes are highly re-ordered?',
    permission: Permission.REPORT_READ,
    level: 'simple',
  },
  {
    question: 'Which category dropped the most vs last month, and which dishes drove it?',
    permission: Permission.REPORT_READ,
    level: 'complex',
  },
  {
    question: 'Which dishes sold less than they did last month?',
    permission: Permission.REPORT_READ,
    level: 'complex',
  },
  {
    question: 'Did sales go up vs the same days last month? Split it by payment method.',
    permission: Permission.REPORT_READ,
    level: 'complex',
  },
  {
    question: 'Which dish grew the most compared to last month, and in which category?',
    permission: Permission.REPORT_READ,
    level: 'complex',
  },
  {
    question: 'Show the 5 slowest dishes this month and how they did last month',
    permission: Permission.REPORT_READ,
    level: 'complex',
  },

  // ─── Reservations ───────────────────────────────────────────────────────
  {
    question: 'How many covers are booked this week?',
    permission: Permission.RESERVATION_READ,
    level: 'simple',
    pinned: true,
  },
  {
    question: 'Which reservations were created on 25th December?',
    permission: Permission.RESERVATION_READ,
    level: 'simple',
  },
  {
    question: 'What is our no-show rate this month?',
    permission: Permission.RESERVATION_READ,
    level: 'simple',
  },
  {
    question: 'Who are our most frequent guests?',
    permission: Permission.RESERVATION_READ,
    level: 'simple',
  },
  {
    question: 'What is our no-show rate this month, and which party size no-shows most?',
    permission: Permission.RESERVATION_READ,
    level: 'complex',
  },
  {
    question: 'Are bookings up vs last month? Break them down by party size.',
    permission: Permission.RESERVATION_READ,
    level: 'complex',
  },

  // ─── Waste, voids and stock ─────────────────────────────────────────────
  {
    question: 'How much did we waste this week?',
    permission: Permission.WASTE_READ,
    level: 'simple',
  },
  {
    question: 'What do we waste the most this month?',
    permission: Permission.WASTE_READ,
    level: 'simple',
  },
  {
    question: 'Is waste up compared with last week, and which reason changed the most?',
    permission: Permission.WASTE_READ,
    level: 'complex',
  },
  {
    question: 'Which dish was voided most last month?',
    permission: Permission.LOSS_READ,
    level: 'simple',
  },
  {
    question: 'How much did we lose to voids last month?',
    permission: Permission.LOSS_READ,
    level: 'simple',
  },
  {
    question: 'Which staff member voids the most cooked food, and which dishes do they void?',
    permission: Permission.LOSS_READ,
    level: 'complex',
  },
  {
    question: 'How much of last month’s void loss was food that was already cooked?',
    permission: Permission.LOSS_READ,
    level: 'complex',
  },
  { question: 'What is running low in stock?', permission: Permission.STOCK_READ, level: 'simple' },
  { question: 'How much is our stock worth?', permission: Permission.STOCK_READ, level: 'simple' },
];

/** A deterministic shuffle: the same seed gives the same order (so it can be tested). */
function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!] as [T, T];
  }
  return out;
}

/** Small seeded generator (mulberry32) for repeatable picks in tests. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Picks what a new chat shows, from what the user may ask: the pinned questions, then a fresh
 * draw of the rest, aiming for `size` in total with about a third of them complex. Questions
 * from different data areas are spread out so the list is not all about one thing.
 */
export function pickStarters(
  can: (permission: Permission) => boolean,
  random: () => number = Math.random,
  size = 6,
): string[] {
  const allowed = STARTERS.filter((s) => can(s.permission));
  const pinned = allowed.filter((s) => s.pinned);
  const pool = shuffled(
    allowed.filter((s) => !s.pinned),
    random,
  );
  const wantComplex = Math.max(1, Math.round(size / 3));
  const picks: Starter[] = [...pinned];
  const take = (level: Starter['level'], count: number): void => {
    for (const candidate of pool) {
      if (count <= 0 || picks.length >= size) return;
      if (candidate.level !== level || picks.includes(candidate)) continue;
      // Spread areas: at most two from one permission.
      if (picks.filter((p) => p.permission === candidate.permission).length >= 2) continue;
      picks.push(candidate);
      count -= 1;
    }
  };
  take('complex', wantComplex);
  take('simple', size - picks.length);
  // Short on one kind (limited permissions): fill from whatever is left.
  for (const candidate of pool) {
    if (picks.length >= size) break;
    if (!picks.includes(candidate)) picks.push(candidate);
  }
  // Simple questions first, so the easy ones are the first thing seen.
  return [
    ...picks.filter((p) => p.level === 'simple'),
    ...picks.filter((p) => p.level === 'complex'),
  ].map((p) => p.question);
}
