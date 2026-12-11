import { localDate, Random, weekdayOf } from './support';

/*
 * The story, as data. Twelve weeks of John's Bistro: six quiet weeks (the void baseline), the
 * opening count, then six weeks in which paneer goes missing through cooked voids on one
 * captain's tables, chicken leaks with no pattern, a supplier short-delivers prawns, and the usual
 * honest mistakes happen. Nothing here touches the API; `run.ts` plays it.
 */

export type Captain = 'karan' | 'rohan';
export type Stage = 'PENDING' | 'PREPARING' | 'READY' | 'COMPLETED';
export type Outcome =
  'UNRESOLVED' | 'SERVED_ELSEWHERE' | 'RETURN_TO_STOCK' | 'GIVEN_TO_GUEST' | 'WASTE';
export type VoidReason = 'Guest changed mind' | 'Wrong item entered' | 'Taking too long' | 'Other';
export type Payment = 'CASH' | 'UPI' | 'CARD' | 'SPLIT';

export type PlannedVoid = {
  /** Index into the order's lines. */
  line: number;
  quantity: number;
  stage: Stage;
  reason: VoidReason;
  note?: string;
  /**
   * "Guest still pays" (REST-151): the dish stays on the bill. Sent on every void, so a reason
   * that presets it ("Guest changed mind") doesn't charge the story's suspicious voids.
   */
  charged?: boolean;
  outcome: Outcome;
  /** Why it is in the story (printed in the run log). */
  tag?: string;
};

export type PlannedOrder = {
  /** Minutes past local midnight the guests sit down. */
  seatMinute: number;
  captain: Captain;
  guests: number;
  lines: { dish: string; quantity: number }[];
  voids: PlannedVoid[];
  discount?: { pct: number; reason: string };
  cancelFirstBill?: string;
  payment: Payment;
};

export type PlannedDelivery = {
  minute: number;
  /** Ingredient → [ordered, received] in KG / L. */
  lines: { item: string; ordered: number; received: number; unit: SupplyUnit }[];
  note?: string;
};

/** A waste log: an ingredient (with its unit) or plated dishes (portions). */
export type PlannedWaste = {
  minute: number;
  reason: string;
  note?: string;
  tag?: string;
  item:
    | { subject: 'INGREDIENT'; name: string; quantity: string; unit: 'KG' | 'L' | 'G' }
    | { subject: 'DISH'; name: string; quantity: string };
};

export type PlannedDay = {
  offset: number;
  date: string;
  weekday: number;
  inWindow: boolean;
  deliveries: PlannedDelivery[];
  waste: PlannedWaste[];
  orders: PlannedOrder[];
};

export const WINDOW_DAYS = 42;
export const BASELINE_DAYS = 42;
/** The opening count, on the morning the window starts. */
export const FIRST_COUNT_MINUTE = 9 * 60 + 30;

/** Dishes with recipes in the seeded menu, weighted by how often they're ordered. */
const MENU: readonly (readonly [string, number])[] = [
  ['Paneer Tikka', 2],
  ['Karahi Paneer', 2],
  ['Palak Paneer', 2],
  ['Chicken Tikka', 5],
  ['Butter Chicken', 7],
  ['Chicken Biryani', 6],
  ['Crispy Prawns', 4],
  ['Goan Fish Curry', 3],
  ['Mutton Rogan Josh', 3],
  ['Daal Makhni', 6],
  ['Butter Naan', 10],
  ['Garlic Naan', 6],
  ['Jeera Rice', 5],
  ['Greek Salad', 3],
  ['Caesar Salad', 2],
  ['Tomato Basil Soup', 4],
  ['Margherita Pizza', 3],
  ['Fettuccine Alfredo', 3],
  ['Mushroom Garlic Toast', 3],
  ['Brownie with Ice Cream', 3],
];
export const DISHES = MENU.map(([name]) => name);

/** Units a supplier line can be bought in (the stock item's base unit is G, ML or UNIT). */
export type SupplyUnit = 'G' | 'KG' | 'ML' | 'L' | 'UNIT';

/** Weekly delivery per supplier run, covering the week's use of each ingredient. */
const WEEKLY: readonly { item: string; quantity: number; unit: SupplyUnit }[] = [
  { item: 'Paneer', quantity: 4.5, unit: 'KG' },
  { item: 'Butter', quantity: 5, unit: 'KG' },
  { item: 'Cream', quantity: 3, unit: 'L' },
  { item: 'Cheese', quantity: 2, unit: 'KG' },
  { item: 'Mozzarella Cheese', quantity: 1.5, unit: 'KG' },
  { item: 'Chicken', quantity: 14, unit: 'KG' },
  { item: 'Mutton', quantity: 2.5, unit: 'KG' },
  { item: 'Fish', quantity: 2.5, unit: 'KG' },
  { item: 'Prawns', quantity: 3, unit: 'KG' },
  { item: 'Onion', quantity: 5, unit: 'KG' },
  // Used by the dishes above but never bought in the seeded data, so each count window had no
  // stock to sell from and every sale showed as a CHECK. Quantities are six weeks' use ÷ 6.
  { item: 'Tomato', quantity: 11.5, unit: 'KG' },
  { item: 'Refined Flour', quantity: 7, unit: 'KG' },
  { item: 'Yogurt', quantity: 4, unit: 'KG' },
  { item: 'Black Lentils', quantity: 2.5, unit: 'KG' },
  { item: 'Spinach', quantity: 2, unit: 'KG' },
  { item: 'Pasta', quantity: 1.6, unit: 'KG' },
  { item: 'Vanilla Ice Cream', quantity: 1.1, unit: 'L' },
  { item: 'Lettuce', quantity: 1.1, unit: 'KG' },
  { item: 'Cucumber', quantity: 1.1, unit: 'KG' },
  { item: 'Capsicum', quantity: 0.9, unit: 'KG' },
  { item: 'Tomato Sauce', quantity: 0.9, unit: 'L' },
  { item: 'Dark Chocolate', quantity: 0.9, unit: 'KG' },
  { item: 'Mushroom', quantity: 0.9, unit: 'KG' },
  { item: 'Garlic', quantity: 0.7, unit: 'KG' },
  { item: 'Kidney Beans', quantity: 0.6, unit: 'KG' },
  { item: 'Cashew Nuts', quantity: 0.5, unit: 'KG' },
  { item: 'Olive Oil', quantity: 0.4, unit: 'L' },
  { item: 'Garam Masala', quantity: 0.3, unit: 'KG' },
  { item: 'Basil', quantity: 150, unit: 'G' },
  { item: 'Mint Leaves', quantity: 150, unit: 'G' },
  { item: 'Kasuri Methi', quantity: 50, unit: 'G' },
  { item: 'Egg', quantity: 40, unit: 'UNIT' },
  { item: 'Lemon', quantity: 20, unit: 'UNIT' },
  { item: 'Pizza Dough', quantity: 12, unit: 'UNIT' },
  { item: 'Bread', quantity: 6, unit: 'UNIT' },
];

const DISCOUNT_REASONS = ['Regular guest', 'Birthday', 'Complaint about delay', 'Corporate tie-up'];

export type ScenarioPlan = { days: PlannedDay[]; firstCountDate: string };

export function buildPlan(timeZone: string, now = new Date()): ScenarioPlan {
  const random = new Random(94);
  const days: PlannedDay[] = [];
  for (let offset = -(WINDOW_DAYS + BASELINE_DAYS); offset <= -1; offset += 1) {
    const date = localDate(timeZone, offset, now);
    days.push({
      offset,
      date,
      weekday: weekdayOf(date),
      inWindow: offset >= -WINDOW_DAYS,
      deliveries: [],
      waste: [],
      orders: [],
    });
  }
  const byOffset = (offset: number): PlannedDay => days.find((day) => day.offset === offset)!;
  const windowDays = days.filter((day) => day.inWindow);

  // ---- Regular service --------------------------------------------------------------------
  for (const day of days) {
    const weekend = day.weekday === 5 || day.weekday === 6;
    const lunch = day.inWindow ? 4 : 2;
    const evening = day.inWindow ? (weekend ? 8 : 6) : weekend ? 4 : 3;
    for (let i = 0; i < lunch; i += 1) {
      day.orders.push(
        regularOrder(random, 12 * 60 + Math.round((i * 150) / lunch) + random.int(0, 15)),
      );
    }
    for (let i = 0; i < evening; i += 1) {
      day.orders.push(
        regularOrder(random, 19 * 60 + Math.round((i * 180) / evening) + random.int(0, 15)),
      );
    }
    // Weekly deliveries on Mondays, every ingredient at its usual quantity.
    if (day.weekday === 1) {
      day.deliveries.push({
        minute: 10 * 60 + 30,
        lines: WEEKLY.map(({ item, quantity, unit }) => ({
          item,
          ordered: quantity,
          received: quantity,
          unit,
        })),
      });
    }
  }

  // ---- Baseline void rate: honest mistakes before the kitchen starts, all twelve weeks ----
  for (const day of days) {
    for (const order of day.orders) {
      if (!random.chance(0.05) || order.voids.length) continue;
      order.voids.push({
        line: order.lines.length - 1,
        quantity: 1,
        stage: 'PENDING',
        reason: random.chance(0.6) ? 'Wrong item entered' : 'Guest changed mind',
        outcome: 'UNRESOLVED',
      });
    }
  }
  // A few cooked voids in the quiet weeks, all dealt with properly (logged as waste).
  for (const offset of [-80, -71, -63, -55, -47]) {
    const order = byOffset(offset).orders[2]!;
    order.lines[0] = {
      dish: random.pick(['Daal Makhni', 'Jeera Rice', 'Tomato Basil Soup']),
      quantity: 1,
    };
    order.voids = [
      {
        line: 0,
        quantity: 1,
        stage: 'COMPLETED',
        reason: 'Other',
        note: 'Spilled at the pass',
        outcome: 'WASTE',
      },
    ];
  }

  // ---- Paneer: six cooked voids on Karan's tables, Tue and Fri evenings, pressed by Meera ----
  const evenings = (weekday: number) =>
    windowDays.filter((day) => day.weekday === weekday).map((day) => day.offset);
  const tuesdays = evenings(2).slice(-3);
  const fridays = evenings(5).slice(-3);
  const paneerVoids: {
    offset: number;
    dish: string;
    stage: Stage;
    reason: VoidReason;
    outcome: Outcome;
  }[] = [
    {
      offset: tuesdays[0]!,
      dish: 'Paneer Tikka',
      stage: 'READY',
      reason: 'Taking too long',
      outcome: 'UNRESOLVED',
    },
    {
      offset: fridays[0]!,
      dish: 'Paneer Tikka',
      stage: 'COMPLETED',
      reason: 'Guest changed mind',
      outcome: 'SERVED_ELSEWHERE',
    },
    {
      offset: tuesdays[1]!,
      dish: 'Palak Paneer',
      stage: 'READY',
      reason: 'Taking too long',
      outcome: 'SERVED_ELSEWHERE',
    },
    {
      offset: fridays[1]!,
      dish: 'Paneer Tikka',
      stage: 'COMPLETED',
      reason: 'Guest changed mind',
      outcome: 'UNRESOLVED',
    },
    {
      offset: fridays[2]!,
      dish: 'Paneer Tikka',
      stage: 'READY',
      reason: 'Taking too long',
      outcome: 'UNRESOLVED',
    },
    {
      offset: fridays[2]!,
      dish: 'Paneer Tikka',
      stage: 'COMPLETED',
      reason: 'Guest changed mind',
      outcome: 'UNRESOLVED',
    },
  ];
  paneerVoids.forEach((entry, index) => {
    const day = byOffset(entry.offset);
    day.orders.push({
      seatMinute: 19 * 60 + 40 + index * 7,
      captain: 'karan',
      guests: random.int(2, 4),
      lines: [
        { dish: entry.dish, quantity: 2 },
        { dish: 'Butter Naan', quantity: 2 },
        { dish: random.pick(['Daal Makhni', 'Jeera Rice']), quantity: 1 },
      ],
      voids: [
        {
          line: 0,
          quantity: 2,
          stage: entry.stage,
          reason: entry.reason,
          outcome: entry.outcome,
          tag: 'paneer pattern',
        },
      ],
      payment: 'CASH',
    });
  });
  // The last Friday also sees a mutton void on Karan's table: Meera's and Karan's third void of
  // the shift, which raises the repeated-voids flags for both.
  byOffset(fridays[2]!).orders.push({
    seatMinute: 20 * 60 + 35,
    captain: 'karan',
    guests: 3,
    lines: [
      { dish: 'Mutton Rogan Josh', quantity: 1 },
      { dish: 'Garlic Naan', quantity: 3 },
    ],
    voids: [
      {
        line: 0,
        quantity: 1,
        stage: 'COMPLETED',
        reason: 'Taking too long',
        outcome: 'UNRESOLVED',
        tag: 'third void of the shift',
      },
    ],
    payment: 'CASH',
  });

  // ---- Every way a cooked void can end (mutton), plus innocent ones ------------------------
  const special = (
    offset: number,
    seatMinute: number,
    captain: Captain,
    dish: string,
    voided: Omit<PlannedVoid, 'line'>,
  ): void => {
    byOffset(offset).orders.push({
      seatMinute,
      captain,
      guests: random.int(2, 4),
      lines: [
        { dish, quantity: voided.quantity },
        { dish: 'Jeera Rice', quantity: 1 },
      ],
      voids: [{ line: 0, ...voided }],
      payment: random.pick(['CASH', 'UPI', 'CARD'] as const),
    });
  };
  special(-30, 20 * 60 + 10, 'rohan', 'Mutton Rogan Josh', {
    quantity: 1,
    stage: 'COMPLETED',
    reason: 'Guest changed mind',
    outcome: 'WASTE',
    tag: 'mutton → logged as waste',
  });
  special(-22, 13 * 60 + 5, 'rohan', 'Mutton Rogan Josh', {
    quantity: 1,
    stage: 'READY',
    reason: 'Other',
    note: 'Sent to the wrong table',
    outcome: 'SERVED_ELSEWHERE',
    tag: 'mutton → served elsewhere',
  });
  special(-15, 19 * 60 + 50, 'karan', 'Mutton Rogan Josh', {
    quantity: 1,
    stage: 'PREPARING',
    reason: 'Guest changed mind',
    outcome: 'RETURN_TO_STOCK',
    tag: 'mutton → put back to stock',
  });
  special(-35, 19 * 60 + 25, 'rohan', 'Paneer Tikka', {
    quantity: 1,
    stage: 'PENDING',
    reason: 'Wrong item entered',
    outcome: 'UNRESOLVED',
    tag: 'paneer, innocent (before cooking)',
  });
  special(-18, 13 * 60 + 20, 'karan', 'Karahi Paneer', {
    quantity: 1,
    stage: 'READY',
    reason: 'Wrong item entered',
    outcome: 'WASTE',
    tag: 'paneer, innocent (logged as waste)',
  });
  special(-27, 20 * 60 + 15, 'rohan', 'Goan Fish Curry', {
    quantity: 1,
    stage: 'COMPLETED',
    reason: 'Wrong item entered',
    outcome: 'WASTE',
    tag: 'fish, innocent',
  });
  special(-12, 20 * 60 + 40, 'rohan', 'Butter Chicken', {
    quantity: 1,
    stage: 'COMPLETED',
    reason: 'Guest changed mind',
    outcome: 'SERVED_ELSEWHERE',
    tag: 'chicken, single void',
  });

  // ---- Bills: Rohan's discounts, a cooked bill cancelled, large discounts -------------------
  for (const day of windowDays) {
    for (const order of day.orders) {
      if (order.discount) continue;
      if (order.captain === 'rohan' && random.chance(0.35)) {
        order.discount = { pct: random.int(10, 14), reason: random.pick(DISCOUNT_REASONS) };
      } else if (order.captain === 'karan' && random.chance(0.05)) {
        order.discount = { pct: 5, reason: 'Regular guest' };
      }
    }
  }
  for (const offset of [-25, -11, -4]) {
    const order = byOffset(offset).orders.find((o) => o.captain === 'rohan' && !o.voids.length);
    if (order) order.discount = { pct: 18, reason: random.pick(DISCOUNT_REASONS) };
  }
  const cancelled = byOffset(-9).orders.find(
    (o) => o.captain === 'rohan' && !o.voids.length && !o.discount,
  );
  if (cancelled) cancelled.cancelFirstBill = 'Guest request';

  // ---- Deliveries: one short prawn delivery ------------------------------------------------
  const shortWeek = windowDays.filter((day) => day.weekday === 1)[2];
  if (shortWeek) {
    const prawns = shortWeek.deliveries[0]!.lines.find((line) => line.item === 'Prawns')!;
    prawns.ordered = 3;
    prawns.received = 2;
    shortWeek.deliveries[0]!.note = 'Supplier delivered 2 kg of the 3 kg prawns ordered';
  }

  // ---- Waste: genuine, logged with a photo. Logged waste is subtracted before the gap, so it
  // explains usage instead of looking like loss. Heavy entries are escalated and Meera
  // acknowledges them the next morning.
  const ingredient = (
    offset: number,
    minute: number,
    name: string,
    quantity: string,
    unit: 'KG' | 'L' | 'G',
    reason: string,
    note?: string,
    tag?: string,
  ) =>
    byOffset(offset).waste.push({
      minute,
      reason,
      note,
      tag,
      item: { subject: 'INGREDIENT', name, quantity, unit },
    });
  const dish = (
    offset: number,
    minute: number,
    name: string,
    portions: number,
    reason: string,
    note?: string,
    tag?: string,
  ) =>
    byOffset(offset).waste.push({
      minute,
      reason,
      note,
      tag,
      item: { subject: 'DISH', name, quantity: String(portions) },
    });

  // Routine prep trim every Wednesday (covered by the recipe buffer), all twelve weeks.
  for (const day of days.filter((d) => d.weekday === 3)) {
    ingredient(
      day.offset,
      11 * 60 + 15,
      'Onion',
      String(random.int(150, 300)),
      'G',
      'Prep trim / peeling',
    );
  }
  // Baseline weeks.
  ingredient(
    -60,
    16 * 60 + 30,
    'Onion',
    '1',
    'KG',
    'Expired / spoiled',
    'Sack went soft in the store',
  );
  ingredient(-50, 16 * 60 + 30, 'Butter', '200', 'G', 'Spill');
  // The analysed weeks.
  dish(
    -29,
    21 * 60 + 40,
    'Daal Makhni',
    4,
    'Overcooked / burnt',
    'Pot caught at the bottom during the rush',
    'burnt batch of daal (4 portions)',
  );
  dish(
    -23,
    13 * 60 + 50,
    'Goan Fish Curry',
    1,
    'Guest return',
    'Guest found it too spicy; remade',
    'guest return',
  );
  ingredient(-20, 16 * 60 + 30, 'Paneer', '400', 'G', 'Expired / spoiled', 'Block past its date');
  dish(
    -19,
    20 * 60 + 45,
    'Paneer Tikka',
    3,
    'Dropped / accident',
    'Server slipped carrying a full tray',
    'dropped tray (heavy)',
  );
  dish(
    -19,
    20 * 60 + 46,
    'Butter Chicken',
    2,
    'Dropped / accident',
    'Same tray',
    'dropped tray (heavy)',
  );
  ingredient(-16, 16 * 60 + 30, 'Cream', '0.5', 'L', 'Spill');
  ingredient(
    -13,
    9 * 60 + 15,
    'Chicken',
    '4',
    'KG',
    'Expired / spoiled',
    'Walk-in chiller tripped overnight',
    'chiller failure (heavy)',
  );
  ingredient(
    -13,
    9 * 60 + 20,
    'Cream',
    '1.5',
    'L',
    'Expired / spoiled',
    'Walk-in chiller tripped overnight',
    'chiller failure (heavy)',
  );
  ingredient(-8, 16 * 60 + 30, 'Chicken', '300', 'G', 'Dropped / accident');
  dish(
    -6,
    20 * 60 + 20,
    'Butter Chicken',
    1,
    'Guest return',
    'Served cold; remade',
    'guest return',
  );
  ingredient(-3, 12 * 60 + 40, 'Butter', '500', 'G', 'Spill', 'Tub knocked off the shelf');

  // A guest changes their mind about a cooked dish: voided and logged as waste.
  special(-5, 20 * 60 + 5, 'rohan', 'Chicken Biryani', {
    quantity: 2,
    stage: 'COMPLETED',
    reason: 'Guest changed mind',
    outcome: 'WASTE',
    tag: 'chicken, guest changed mind → logged as waste',
  });

  // REST-151: voids the guest still paid for. Last, so the story's random draws above stay put.
  special(-9, 20 * 60 + 30, 'rohan', 'Mutton Rogan Josh', {
    quantity: 1,
    stage: 'READY',
    reason: 'Guest changed mind',
    charged: true,
    outcome: 'GIVEN_TO_GUEST',
    tag: 'mutton, guest still pays → packed to go (given to guest)',
  });
  special(-7, 13 * 60 + 15, 'karan', 'Goan Fish Curry', {
    quantity: 1,
    stage: 'COMPLETED',
    reason: 'Guest changed mind',
    charged: true,
    outcome: 'UNRESOLVED',
    tag: 'fish, guest still pays, left unresolved (not suspicious)',
  });

  for (const day of days) day.orders.sort((a, b) => a.seatMinute - b.seatMinute);
  return { days, firstCountDate: localDate(timeZone, -WINDOW_DAYS, now) };
}

function regularOrder(random: Random, seatMinute: number): PlannedOrder {
  const guests = random.int(1, 6);
  const lineCount = Math.min(4, Math.max(2, Math.round(guests * 0.7) + random.int(0, 1)));
  const lines: PlannedOrder['lines'] = [];
  while (lines.length < lineCount) {
    const dish = random.weighted(MENU);
    if (lines.some((line) => line.dish === dish)) continue;
    lines.push({ dish, quantity: random.chance(0.3) ? 2 : 1 });
  }
  return {
    seatMinute,
    captain: random.chance(0.5) ? 'karan' : 'rohan',
    guests,
    lines,
    voids: [],
    payment: random.weighted([
      ['CASH', 60],
      ['UPI', 25],
      ['CARD', 10],
      ['SPLIT', 5],
    ] as const),
  };
}
