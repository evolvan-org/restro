import type { BillStatus, PaymentMethod, Prisma, VoidResolutionStatus } from '@rms/db';

import { Decimal, ZERO } from '../../stock/stock-ledger';
import type { DishUsage, VoidOutcomes } from './variance';

/*
 * Detection checks for one CRITICAL ingredient (REST-94 plan §4.2). Pure: the loader hands over
 * plain evidence, these functions return findings with exact numbers and the record ids they rest
 * on. Code finds; the AI narrative (step 13) only explains these findings.
 */

type D = Prisma.Decimal;

export type RecordType = 'kot' | 'bill' | 'count' | 'receipt' | 'waste' | 'void';
export type RecordRef = { type: RecordType; id: string; label: string };
export type Person = { id: string; name: string };

export type EvidenceVoid = {
  id: string;
  kotId: string;
  kotNumber: string;
  orderId: string;
  dishName: string;
  quantity: number;
  /** This ingredient's usage in the voided units (base units). */
  usage: D;
  /** Price of the voided units (unit price × quantity). */
  value: D;
  voidedAt: Date;
  cookingStartedAt: Date | null;
  reasonName: string;
  innocent: boolean;
  voidedBy: Person;
  captain: Person | null;
  resolution: VoidResolutionStatus;
  resolvedBy: Person | null;
  wasteEntryId: string | null;
  /** The guest still paid for the voided units (REST-151): the revenue was collected. */
  chargedToGuest: boolean;
  /** Served to another table's ticket line (REST-151): the link is the proof. */
  servedToKotItemId?: string | null;
};

/** A KOT line's served usage of this ingredient (theoretical share), when it was deducted. */
export type EvidenceSale = {
  kotId: string;
  kotNumber: string;
  orderId: string;
  usage: D;
  at: Date;
};

export type EvidenceReceipt = {
  receiptId: string;
  label: string;
  lineId: string;
  quantity: D;
  receivedAt: Date;
  purchaseOrderLine: { quantity: D; quantityReceived: D } | null;
};

export type EvidenceBill = {
  billId: string;
  billNumber: string;
  orderId: string;
  status: BillStatus;
  subtotal: D;
  totalAmount: D;
  guestCount: number | null;
  paymentMethods: PaymentMethod[];
  /** The order had KOT lines whose stock was deducted (food was cooked). */
  cooked: boolean;
  discounts: { actor: Person; at: Date; before: D; after: D; reason: string | null }[];
};

export type ServicePeriod = { name: string; startMinute: number; endMinute: number };

export type CaseEvidence = {
  ingredient: { id: string; name: string; baseUnit: 'G' | 'ML' | 'UNIT'; unitCost: D | null };
  window: { start: Date; end: Date };
  timeZone: string;
  servicePeriods: readonly ServicePeriod[];
  variance: {
    id: string;
    variance: D;
    variancePct: D | null;
    lossAmount: D | null;
    opening: D;
    received: D;
    waste: D;
    closing: D;
    actual: D;
    theoretical: D;
    voidedCooked: D;
    voidOutcomes: VoidOutcomes;
    dishBreakdown: readonly DishUsage[];
  };
  /** Opening and closing count lines. */
  counts: { previous: RecordRef; current: RecordRef };
  sales: readonly EvidenceSale[];
  /** Voids after cooking on KOT lines that used this ingredient in the window. */
  voids: readonly EvidenceVoid[];
  receipts: readonly EvidenceReceipt[];
  wasteRecords: readonly RecordRef[];
  /** Every void after cooking in the restaurant in the window, and in the 6 weeks before it. */
  windowVoids: readonly { voidedById: string; captainId: string | null }[];
  baselineVoids: readonly { voidedById: string; captainId: string | null }[];
  bills: readonly EvidenceBill[];
  /** A later submitted count of this ingredient exists (a recount). */
  recounted: boolean;
};

export type Finding = {
  /** Stable id the narrative cites ("F4"). */
  id: string;
  step: number;
  type: string;
  numbers: Record<string, unknown>;
  records: RecordRef[];
};

export type Confidence = 'LOW' | 'MEDIUM' | 'HIGH';

export type CaseFindings = {
  version: 1;
  ingredient: { id: string; name: string; baseUnit: 'G' | 'ML' | 'UNIT' };
  window: { start: string; end: string; days: number };
  gap: { quantity: string; pct: string | null; amount: string | null };
  steps: Finding[];
  confidence: Confidence;
  estimates: { monthlyFoodCost: string | null; monthlyUnbilled: string | null };
  people: Person[];
};

const BASELINE_WEEKS = 6;
const MIN_PATTERN_VOIDS = 3;
const q3 = (value: D): string => value.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed();
const q2 = (value: D): string => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const pct = (part: D, whole: D): number =>
  whole.lte(0) ? 0 : part.div(whole).mul(100).toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toNumber();
const sum = (values: readonly D[]): D => values.reduce((total, value) => total.plus(value), ZERO);

/** "KOT-000510" stays as it is; a bare "K-221" becomes "KOT K-221". */
export const kotLabel = (kotNumber: string): string =>
  /^kot/i.test(kotNumber) ? kotNumber : `KOT ${kotNumber}`;
const kotRef = (v: { kotId: string; kotNumber: string }): RecordRef => ({
  type: 'kot',
  id: v.kotId,
  label: kotLabel(v.kotNumber),
});
const voidRef = (v: EvidenceVoid): RecordRef => ({
  type: 'void',
  id: v.id,
  label: `Void · ${kotLabel(v.kotNumber)}`,
});
const billRef = (b: EvidenceBill): RecordRef => ({
  type: 'bill',
  id: b.billId,
  label: `Bill ${b.billNumber}`,
});

function uniqueRefs(refs: readonly RecordRef[]): RecordRef[] {
  const seen = new Set<string>();
  return refs.filter((ref) => {
    const key = `${ref.type}:${ref.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Not marked usually-innocent, not paid for by the guest, and the food wasn't logged as waste, put
 * back or given to the guest (REST-151: a charged void collected its revenue, whatever happened to
 * the dish).
 */
export function isSuspicious(entry: EvidenceVoid): boolean {
  return (
    !entry.innocent &&
    !entry.chargedToGuest &&
    (entry.resolution === 'PENDING_RESOLUTION' ||
      (entry.resolution === 'SERVED_ELSEWHERE' && !entry.servedToKotItemId))
  );
}

export function windowDays(window: { start: Date; end: Date }): number {
  const days = (window.end.getTime() - window.start.getTime()) / 86_400_000;
  return Math.max(1, Math.round(days * 10) / 10);
}

// ---- Shifts ---------------------------------------------------------------------

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** Local day, weekday and service period of a moment, in the restaurant's timezone. */
export function shiftOf(
  at: Date,
  timeZone: string,
  periods: readonly ServicePeriod[],
): { day: string; weekday: string; period: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  const period = periods.find(({ startMinute, endMinute }) =>
    endMinute > startMinute
      ? minute >= startMinute && minute < endMinute
      : minute >= startMinute || minute < endMinute,
  );
  const weekday = WEEKDAYS.find((name) => name === parts.weekday) ?? String(parts.weekday);
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    weekday,
    period: period?.name ?? 'Other',
  };
}

// ---- Checks ---------------------------------------------------------------------

export function stockMath(e: CaseEvidence): Finding {
  const v = e.variance;
  return {
    id: 'F1',
    step: 1,
    type: 'stockMath',
    numbers: {
      opening: q3(v.opening),
      received: q3(v.received),
      waste: q3(v.waste),
      closing: q3(v.closing),
      actual: q3(v.actual),
      theoretical: q3(v.theoretical),
      gap: q3(v.variance),
      gapPct: v.variancePct?.toFixed(2) ?? null,
      gapAmount: v.lossAmount ? q2(v.lossAmount) : null,
      voidOutcomes: v.voidOutcomes,
    },
    records: [e.counts.previous, e.counts.current],
  };
}

export function salesJustify(e: CaseEvidence): Finding {
  const kots = new Map(e.sales.map((sale) => [sale.kotId, sale]));
  const orders = new Set(e.sales.map((sale) => sale.orderId));
  const bills = e.bills.filter((bill) => orders.has(bill.orderId));
  return {
    id: 'F2',
    step: 2,
    type: 'salesJustify',
    numbers: {
      theoretical: q3(e.variance.theoretical),
      dishes: e.variance.dishBreakdown,
      kots: kots.size,
      orders: orders.size,
      bills: bills.length,
    },
    records: [...kots.values()].slice(0, 20).map(kotRef),
  };
}

export type ReceiptMatch = 'MATCHED' | 'SHORT' | 'OVER' | 'NO_PO';

export function receiptMatch(receipt: EvidenceReceipt): ReceiptMatch {
  const line = receipt.purchaseOrderLine;
  if (!line) return 'NO_PO';
  if (line.quantityReceived.lt(line.quantity)) return 'SHORT';
  return line.quantityReceived.gt(line.quantity) ? 'OVER' : 'MATCHED';
}

export function supplierMatch(e: CaseEvidence): Finding {
  const rows = e.receipts.map((receipt) => ({ receipt, match: receiptMatch(receipt) }));
  const count = (match: ReceiptMatch) => rows.filter((row) => row.match === match).length;
  const ruledOut = rows.length > 0 && rows.every((row) => row.match === 'MATCHED');
  return {
    id: 'F3',
    step: 3,
    type: 'supplierMatch',
    numbers: {
      receipts: rows.length,
      received: q3(sum(e.receipts.map((r) => r.quantity))),
      matched: count('MATCHED'),
      short: count('SHORT'),
      over: count('OVER'),
      noPo: count('NO_PO'),
      ruledOut,
    },
    records: uniqueRefs(
      rows.map(({ receipt }) => ({ type: 'receipt', id: receipt.receiptId, label: receipt.label })),
    ),
  };
}

export function voidsAfterCooking(e: CaseEvidence): Finding {
  return {
    id: 'F4',
    step: 4,
    type: 'voidsAfterCooking',
    numbers: {
      count: e.voids.length,
      usage: q3(sum(e.voids.map((v) => v.usage))),
      voids: e.voids.map((v) => ({
        voidId: v.id,
        kot: kotLabel(v.kotNumber),
        dish: v.dishName,
        voidedAt: v.voidedAt.toISOString(),
        quantity: v.quantity,
        usage: q3(v.usage),
        minutesAfterCookingStarted: v.cookingStartedAt
          ? Math.max(0, Math.round((v.voidedAt.getTime() - v.cookingStartedAt.getTime()) / 60_000))
          : null,
        reason: v.reasonName,
        innocent: v.innocent,
        voidedBy: v.voidedBy.name,
        captain: v.captain?.name ?? null,
        resolution: v.resolution,
        suspicious: isSuspicious(v),
      })),
    },
    records: uniqueRefs(e.voids.flatMap((v) => [voidRef(v), kotRef(v)])),
  };
}

export function voidShareOfGap(e: CaseEvidence): Finding {
  const suspicious = e.voids.filter(isSuspicious);
  const usage = sum(suspicious.map((v) => v.usage));
  return {
    id: 'F5',
    step: 5,
    type: 'voidShareOfGap',
    numbers: {
      suspiciousVoids: suspicious.length,
      suspiciousUsage: q3(usage),
      gap: q3(e.variance.variance),
      sharePct: pct(usage, e.variance.variance),
    },
    records: suspicious.map(voidRef),
  };
}

export function shiftConcentration(e: CaseEvidence): Finding {
  const suspicious = e.voids.filter(isSuspicious);
  const cells = new Map<
    string,
    { day: string; weekday: string; period: string; usage: D; voids: number }
  >();
  const slots = new Map<string, { weekday: string; period: string; usage: D }>();
  for (const entry of suspicious) {
    const shift = shiftOf(entry.voidedAt, e.timeZone, e.servicePeriods);
    const cellKey = `${shift.day}|${shift.period}`;
    const cell = cells.get(cellKey) ?? { ...shift, usage: ZERO, voids: 0 };
    cell.usage = cell.usage.plus(entry.usage);
    cell.voids += 1;
    cells.set(cellKey, cell);
    const slotKey = `${shift.weekday}|${shift.period}`;
    const slot = slots.get(slotKey) ?? {
      weekday: shift.weekday,
      period: shift.period,
      usage: ZERO,
    };
    slot.usage = slot.usage.plus(entry.usage);
    slots.set(slotKey, slot);
  }
  const total = sum(suspicious.map((v) => v.usage));
  const day = (name: string) => WEEKDAYS.indexOf(name as (typeof WEEKDAYS)[number]);
  const ranked = [...slots.values()].sort(
    (a, b) =>
      b.usage.comparedTo(a.usage) ||
      day(a.weekday) - day(b.weekday) ||
      a.period.localeCompare(b.period),
  );
  // The two busiest weekday × period slots: "Tue and Fri evenings".
  const top = ranked.slice(0, 2);
  return {
    id: 'F6',
    step: 6,
    type: 'shiftConcentration',
    numbers: {
      cells: [...cells.values()]
        .sort((a, b) => a.day.localeCompare(b.day) || a.period.localeCompare(b.period))
        .map((cell) => ({ ...cell, usage: q3(cell.usage) })),
      topSlots: top.map((slot) => ({
        ...slot,
        usage: q3(slot.usage),
        sharePct: pct(slot.usage, total),
      })),
      topSlotsSharePct: pct(sum(top.map((slot) => slot.usage)), total),
    },
    records: suspicious.map(voidRef),
  };
}

type StaffRow = {
  person: Person;
  asVoider: { voids: number; usage: string };
  asCaptain: { voids: number; usage: string };
  /** Share of the suspicious usage tied to this person in either role. */
  sharePct: number;
  windowPerWeek: number;
  baselinePerWeek: number;
};

export function staffConcentration(e: CaseEvidence): Finding {
  const suspicious = e.voids.filter(isSuspicious);
  const total = sum(suspicious.map((v) => v.usage));
  const people = new Map<string, Person>();
  for (const entry of e.voids) {
    people.set(entry.voidedBy.id, entry.voidedBy);
    if (entry.captain) people.set(entry.captain.id, entry.captain);
  }
  const weeks = windowDays(e.window) / 7;
  const perWeek = (
    rows: readonly { voidedById: string; captainId: string | null }[],
    id: string,
    w: number,
  ) =>
    Math.round((rows.filter((r) => r.voidedById === id || r.captainId === id).length / w) * 10) /
    10;

  const rows: StaffRow[] = [...people.values()].map((person) => {
    const voided = e.voids.filter((v) => v.voidedBy.id === person.id);
    const captained = e.voids.filter((v) => v.captain?.id === person.id);
    const tied = suspicious.filter(
      (v) => v.voidedBy.id === person.id || v.captain?.id === person.id,
    );
    return {
      person,
      asVoider: { voids: voided.length, usage: q3(sum(voided.map((v) => v.usage))) },
      asCaptain: { voids: captained.length, usage: q3(sum(captained.map((v) => v.usage))) },
      sharePct: pct(sum(tied.map((v) => v.usage)), total),
      windowPerWeek: perWeek(e.windowVoids, person.id, weeks),
      baselinePerWeek: perWeek(e.baselineVoids, person.id, BASELINE_WEEKS),
    };
  });
  rows.sort((a, b) => b.sharePct - a.sharePct || a.person.name.localeCompare(b.person.name));
  return {
    id: 'F7',
    step: 7,
    type: 'staffConcentration',
    numbers: { staff: rows, topSharePct: rows[0]?.sharePct ?? 0, baselineWeeks: BASELINE_WEEKS },
    records: suspicious.map(voidRef),
  };
}

export function billPatterns(e: CaseEvidence): Finding {
  const flaggedOrders = new Set(e.voids.filter(isSuspicious).map((v) => v.orderId));
  const flagged = e.bills.filter((bill) => flaggedOrders.has(bill.orderId));
  const methods: Record<string, number> = {};
  for (const bill of flagged)
    for (const method of bill.paymentMethods) methods[method] = (methods[method] ?? 0) + 1;
  const perCover = (bills: readonly EvidenceBill[]) => {
    const covered = bills.filter((b) => b.status === 'PAID' && b.guestCount && b.guestCount > 0);
    const guests = covered.reduce((total, b) => total + (b.guestCount ?? 0), 0);
    return guests ? q2(sum(covered.map((b) => b.totalAmount)).div(guests)) : null;
  };
  const leaky = e.bills.filter((bill) => bill.cooked && bill.status !== 'PAID');
  return {
    id: 'F8',
    step: 8,
    type: 'billPatterns',
    numbers: {
      flaggedBills: flagged.length,
      paymentMethods: methods,
      cashSharePct: flagged.length
        ? Math.round(((methods.CASH ?? 0) / flagged.length) * 1000) / 10
        : 0,
      perCoverFlagged: perCover(flagged),
      perCoverWindow: perCover(e.bills),
      cookedNotPaid: leaky.map((bill) => ({
        bill: `Bill ${bill.billNumber}`,
        status: bill.status,
      })),
    },
    records: uniqueRefs([...flagged, ...leaky].map(billRef)),
  };
}

export function discounts(e: CaseEvidence): Finding {
  const byActor = new Map<string, { person: Person; count: number; amount: D }>();
  const refs: RecordRef[] = [];
  for (const bill of e.bills) {
    for (const event of bill.discounts) {
      const row = byActor.get(event.actor.id) ?? { person: event.actor, count: 0, amount: ZERO };
      row.count += 1;
      row.amount = row.amount.plus(Decimal.max(ZERO, event.after.minus(event.before)));
      byActor.set(event.actor.id, row);
      refs.push(billRef(bill));
    }
  }
  return {
    id: 'F9',
    step: 9,
    type: 'discounts',
    numbers: {
      events: [...byActor.values()].reduce((total, row) => total + row.count, 0),
      byActor: [...byActor.values()]
        .sort((a, b) => b.amount.comparedTo(a.amount))
        .map((row) => ({ name: row.person.name, count: row.count, amount: q2(row.amount) })),
    },
    records: uniqueRefs(refs),
  };
}

export function resolutions(e: CaseEvidence): Finding {
  const outcomes: Record<string, number> = {};
  const resolvers: Record<string, number> = {};
  for (const entry of e.voids) {
    outcomes[entry.resolution] = (outcomes[entry.resolution] ?? 0) + 1;
    if (entry.resolvedBy)
      resolvers[entry.resolvedBy.name] = (resolvers[entry.resolvedBy.name] ?? 0) + 1;
  }
  return {
    id: 'F10',
    step: 10,
    type: 'resolutions',
    numbers: { outcomes, resolvers, usageByOutcome: e.variance.voidOutcomes },
    records: uniqueRefs([
      ...e.voids.map(voidRef),
      ...e.voids.flatMap((v): RecordRef[] =>
        v.wasteEntryId
          ? [{ type: 'waste', id: v.wasteEntryId, label: `Waste · ${kotLabel(v.kotNumber)}` }]
          : [],
      ),
    ]),
  };
}

/** Coefficient of variation of served usage across day × period cells with sales. */
export function coefficientOfVariation(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean === 0) return null;
  const variance = values.reduce((total, v) => total + (v - mean) ** 2, 0) / values.length;
  return Math.round((Math.sqrt(variance) / mean) * 100) / 100;
}

export function residualSpread(e: CaseEvidence): Finding {
  const suspicious = sum(e.voids.filter(isSuspicious).map((v) => v.usage));
  const residual = Decimal.max(ZERO, e.variance.variance.minus(suspicious));
  const cells = new Map<string, D>();
  for (const sale of e.sales) {
    const shift = shiftOf(sale.at, e.timeZone, e.servicePeriods);
    const key = `${shift.day}|${shift.period}`;
    cells.set(key, (cells.get(key) ?? ZERO).plus(sale.usage));
  }
  const cv = coefficientOfVariation([...cells.values()].map((v) => v.toNumber()));
  return {
    id: 'F11',
    step: 11,
    type: 'residualSpread',
    numbers: {
      residual: q3(residual),
      residualPct: pct(residual, e.variance.variance),
      shifts: cells.size,
      cv,
      // Usage spread evenly over shifts reads as portioning drift rather than one event.
      reading: residual.isZero() ? 'NONE' : cv === null ? 'UNKNOWN' : cv <= 0.5 ? 'EVEN' : 'UNEVEN',
    },
    records: [],
  };
}

export function ruledOut(e: CaseEvidence, found: { supplier: Finding; shifts: Finding }): Finding {
  const supplierRuledOut = found.supplier.numbers.ruledOut === true;
  const topShare = Number(found.shifts.numbers.topSlotsSharePct ?? 0);
  return {
    id: 'F12',
    step: 12,
    type: 'ruledOut',
    numbers: {
      supplier:
        e.receipts.length === 0 ? 'NO_RECEIPTS' : supplierRuledOut ? 'RULED_OUT' : 'NOT_RULED_OUT',
      waste: e.variance.waste.gt(0) ? 'LOGGED' : 'NONE_LOGGED',
      wasteLogged: q3(e.variance.waste),
      // A pattern needs a few voids before the rest of the week can be called normal.
      otherShifts:
        e.voids.filter(isSuspicious).length >= MIN_PATTERN_VOIDS && topShare >= 70
          ? 'NORMAL'
          : 'NOT_CLEAR',
      countError: e.recounted ? 'RECHECKED' : 'NOT_YET_CHECKED',
    },
    records: [...found.supplier.records, ...e.wasteRecords],
  };
}

// ---- Case -----------------------------------------------------------------------

/**
 * HIGH: suspicious voids explain ≥ 50 % of the gap and ≥ 70 % of them tie to one person (as voider
 * or captain). MEDIUM: they explain ≥ 25 %. LOW otherwise.
 */
export function confidenceOf(sharePct: number, topPersonSharePct: number): Confidence {
  if (sharePct >= 50 && topPersonSharePct >= 70) return 'HIGH';
  return sharePct >= 25 ? 'MEDIUM' : 'LOW';
}

export function runDetection(e: CaseEvidence): CaseFindings {
  const supplier = supplierMatch(e);
  const shifts = shiftConcentration(e);
  const share = voidShareOfGap(e);
  const staff = staffConcentration(e);
  const steps = [
    stockMath(e),
    salesJustify(e),
    supplier,
    voidsAfterCooking(e),
    share,
    shifts,
    staff,
    billPatterns(e),
    discounts(e),
    resolutions(e),
    residualSpread(e),
    ruledOut(e, { supplier, shifts }),
  ];

  const suspicious = e.voids.filter(isSuspicious);
  const days = windowDays(e.window);
  const monthly = (value: D) => q2(value.mul(30).div(days));
  const people = new Map<string, Person>();
  for (const entry of e.voids) {
    people.set(entry.voidedBy.id, entry.voidedBy);
    if (entry.captain) people.set(entry.captain.id, entry.captain);
  }

  return {
    version: 1,
    ingredient: { id: e.ingredient.id, name: e.ingredient.name, baseUnit: e.ingredient.baseUnit },
    window: { start: e.window.start.toISOString(), end: e.window.end.toISOString(), days },
    gap: {
      quantity: q3(e.variance.variance),
      pct: e.variance.variancePct?.toFixed(2) ?? null,
      amount: e.variance.lossAmount ? q2(e.variance.lossAmount) : null,
    },
    steps,
    confidence: confidenceOf(Number(share.numbers.sharePct), Number(staff.numbers.topSharePct)),
    estimates: {
      monthlyFoodCost: e.ingredient.unitCost
        ? monthly(sum(suspicious.map((v) => v.usage)).mul(e.ingredient.unitCost))
        : null,
      monthlyUnbilled: suspicious.length ? monthly(sum(suspicious.map((v) => v.value))) : null,
    },
    people: [...people.values()],
  };
}
