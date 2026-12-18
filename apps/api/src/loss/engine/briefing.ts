import type {
  LossCaseActionsState,
  LossCaseBriefing,
  LossCaseReason,
  LossCaseStep,
} from '@rms/api-contract';

/*
 * The case file's plain-language layer (REST-151): turns the frozen detection findings into
 * "Why we think so" lines and suggested next steps. Rules only, no AI: every sentence is built from
 * the numbers the checks produced, so it can't say anything the findings don't.
 */

type Unit = 'G' | 'ML' | 'UNIT';
type Person = { id: string; name: string };
type Step = { type: string; numbers: Record<string, unknown> };

export type BriefingInput = {
  ingredient: { name: string; baseUnit: Unit };
  steps: readonly Step[];
  actions: LossCaseActionsState;
  /** People with an active void restriction. */
  restrictedUserIds: readonly string[];
  /** Staff the findings name (voiders and captains). */
  people: readonly Person[];
};

/** A share of the suspicious voids above which one person (or shift) is "the pattern". */
const PATTERN_SHARE = 70;
const MIN_PATTERN_VOIDS = 3;

const num = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** "1.2 kg", "400 g", "1.5 L", "6 units". */
export function quantityLabel(value: unknown, unit: Unit): string {
  const n = Math.abs(num(value));
  if (unit === 'UNIT') return `${trim(n)} ${n === 1 ? 'unit' : 'units'}`;
  const [small, big] = unit === 'G' ? ['g', 'kg'] : ['ml', 'L'];
  return n >= 1000 ? `${trim(n / 1000)} ${big}` : `${Math.round(n)} ${small}`;
}

function trim(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function names(list: readonly string[]): string {
  if (list.length <= 1) return list[0] ?? '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Tue 18 Nov" from a local day and weekday. */
function dayLabel(day: string, weekday: string): string {
  const [, month, date] = day.split('-');
  return `${weekday} ${Number(date)} ${MONTHS[Number(month) - 1] ?? ''}`.trim();
}

type Staff = {
  person: Person;
  asVoider: { voids: number };
  asCaptain: { voids: number };
  sharePct: number;
  windowPerWeek: number;
  baselinePerWeek: number;
};

export function buildBriefing(input: BriefingInput): LossCaseBriefing {
  const find = (type: string) => input.steps.find((s) => s.type === type)?.numbers ?? {};
  const { name, baseUnit } = input.ingredient;
  const ingredient = name.toLowerCase();
  const qty = (value: unknown) => quantityLabel(value, baseUnit);

  const share = find('voidShareOfGap');
  const suspicious = num(share.suspiciousVoids);
  // Outcomes of the suspicious voids only, so they add up to the count in the line's title.
  const outcomes: Record<string, number> = {};
  for (const v of (find('voidsAfterCooking').voids ?? []) as {
    resolution: string;
    suspicious: boolean;
  }[]) {
    if (v.suspicious) outcomes[v.resolution] = (outcomes[v.resolution] ?? 0) + 1;
  }
  const shifts = find('shiftConcentration');
  const topSlots = (shifts.topSlots ?? []) as { weekday: string; period: string }[];
  const cells = (shifts.cells ?? []) as { day: string; weekday: string; period: string }[];
  const staff = ((find('staffConcentration').staff ?? []) as Staff[]).filter(
    (row) => row.sharePct > 0,
  );
  const ruled = find('ruledOut');
  const supplier = find('supplierMatch');
  const residual = find('residualSpread');
  const bills = find('billPatterns');
  const cookedNotPaid = (bills.cookedNotPaid ?? []) as unknown[];

  const reasons: LossCaseReason[] = [];
  const pattern = suspicious >= MIN_PATTERN_VOIDS;

  // ---- Voids after cooking ----
  if (suspicious > 0) {
    const unresolved = outcomes.PENDING_RESOLUTION ?? 0;
    const elsewhere = outcomes.SERVED_ELSEWHERE ?? 0;
    const outcomeText = [
      unresolved ? `${unresolved} never resolved` : '',
      elsewhere ? `${elsewhere} “served to another table”` : '',
    ]
      .filter(Boolean)
      .join(', ');
    reasons.push({
      kind: 'FLAG',
      title: `${plural(suspicious, `${ingredient} dish`, `${ingredient} dishes`)} voided after cooking, with no waste log and no payment`,
      detail: `${qty(share.suspiciousUsage)} of ${ingredient}, ${num(share.sharePct)}% of what’s missing.${outcomeText ? ` ${outcomeText[0]!.toUpperCase()}${outcomeText.slice(1)}.` : ''}`,
      tab: 'voids',
    });
  } else {
    reasons.push({
      kind: 'OK',
      title: 'Ruled out: voided dishes',
      detail: `No ${ingredient} dish was voided after cooking without a waste log or payment.`,
      tab: 'voids',
    });
  }

  // ---- People ----
  const tied = staff.filter((row) => row.sharePct >= PATTERN_SHARE);
  if (pattern && tied.length) {
    const voiders = tied.filter((row) => row.asVoider.voids > 0).map((row) => row.person.name);
    const captains = tied.filter((row) => row.asCaptain.voids > 0).map((row) => row.person.name);
    const parts = [
      captains.length ? `on ${names(captains.map((n) => `${n}’s`))} tables` : '',
      voiders.length ? `voided by ${names(voiders)}` : '',
    ].filter(Boolean);
    // The rate change matters for whoever pressed void, not the table's captain.
    const top = tied.find((row) => row.asVoider.voids > 0) ?? tied[0]!;
    const rate =
      top.baselinePerWeek > 0 && top.windowPerWeek > top.baselinePerWeek
        ? ` ${top.person.name} voids ${trim(top.windowPerWeek / top.baselinePerWeek)}× as often as in the weeks before.`
        : top.baselinePerWeek === 0 && top.windowPerWeek > 0
          ? ` ${top.person.name} rarely voided before this window.`
          : '';
    reasons.push({
      kind: 'FLAG',
      title: `Most of them were ${parts.join(', ')}`,
      detail: `${tied[0]!.sharePct}% of the suspicious voids tie to ${names(tied.map((r) => r.person.name))}.${rate}`,
      tab: 'people',
    });
  }

  // ---- Shifts ----
  if (pattern && num(shifts.topSlotsSharePct) >= PATTERN_SHARE && topSlots.length) {
    const slots = topSlots.map((slot) => `${slot.weekday} ${slot.period.toLowerCase()}`);
    reasons.push({
      kind: 'FLAG',
      title: `Mostly on ${names(slots)}`,
      detail: `${num(shifts.topSlotsSharePct)}% of the suspicious voids fall on ${topSlots.length === 1 ? 'that shift' : 'those shifts'}.${ruled.otherShifts === 'NORMAL' ? ' Other shifts look normal.' : ''}`,
      tab: 'voids',
    });
  }

  // ---- Bills cancelled after cooking ----
  if (cookedNotPaid.length) {
    reasons.push({
      kind: 'FLAG',
      title: `${plural(cookedNotPaid.length, 'bill')} cancelled after the food was cooked`,
      detail: 'The kitchen used the stock, but no money came in for it.',
      tab: 'checks',
    });
  }

  // ---- Supplier ----
  if (ruled.supplier === 'RULED_OUT') {
    reasons.push({
      kind: 'OK',
      title: 'Ruled out: short deliveries',
      detail: `All ${plural(num(supplier.receipts), 'delivery', 'deliveries')} matched their purchase orders.`,
      tab: 'checks',
    });
  } else if (ruled.supplier === 'NOT_RULED_OUT') {
    const parts = [
      num(supplier.short) ? `${num(supplier.short)} short` : '',
      num(supplier.noPo) ? `${num(supplier.noPo)} without a purchase order` : '',
      num(supplier.over) ? `${num(supplier.over)} over` : '',
    ].filter(Boolean);
    reasons.push({
      kind: 'FLAG',
      title: 'Deliveries don’t match their purchase orders',
      detail: `Of ${plural(num(supplier.receipts), 'delivery', 'deliveries')}: ${parts.join(', ')}. Stock may have been paid for but never arrived.`,
      tab: 'checks',
    });
  } else {
    reasons.push({
      kind: 'OPEN',
      title: `No ${ingredient} deliveries in this window`,
      detail: 'So deliveries can’t explain it, and can’t be checked either.',
      tab: 'checks',
    });
  }

  // ---- Waste ----
  if (ruled.waste === 'LOGGED') {
    reasons.push({
      kind: 'OK',
      title: `Already counted: ${qty(ruled.wasteLogged)} logged as waste`,
      detail: 'Logged waste is taken off before the gap, so it isn’t part of what’s missing.',
      tab: 'checks',
    });
  } else {
    reasons.push({
      kind: 'OPEN',
      title: `No ${ingredient} waste was logged`,
      detail: 'If spoiled or dropped stock is thrown away without logging, it shows up as missing.',
      tab: 'checks',
    });
  }

  // ---- The rest of the gap ----
  if (residual.reading === 'EVEN' && num(residual.residualPct) >= 50) {
    reasons.push({
      kind: 'FLAG',
      title: 'The rest is spread evenly across shifts',
      detail: `${qty(residual.residual)} isn’t tied to any one event. Portions slowly drifting above the recipe look like this.`,
      tab: 'checks',
    });
  }

  // ---- The count itself ----
  reasons.push(
    ruled.countError === 'RECHECKED'
      ? {
          kind: 'OK',
          title: 'Ruled out: a counting mistake',
          detail: `${name} was recounted after this window.`,
          tab: 'checks',
        }
      : {
          kind: 'OPEN',
          title: 'Not checked yet: the count itself',
          detail:
            'A miscount or a wrong unit (g instead of kg) would explain it too. Recount to rule it out.',
          tab: null,
        },
  );

  return {
    reasons,
    steps: suggestedSteps(input, { suspicious, pattern, staff, tied, cells, ruled, residual }),
  };
}

function suggestedSteps(
  input: BriefingInput,
  found: {
    suspicious: number;
    pattern: boolean;
    staff: Staff[];
    tied: Staff[];
    cells: { day: string; weekday: string; period: string }[];
    ruled: Record<string, unknown>;
    residual: Record<string, unknown>;
  },
): LossCaseStep[] {
  const { name } = input.ingredient;
  const ingredient = name.toLowerCase();
  const { actions } = input;
  const checklist = actions.checklist ?? {};
  const ticked = (key: string) => Boolean(checklist[key]?.done);
  const steps: LossCaseStep[] = [];

  steps.push({
    key: 'recount',
    kind: 'RECOUNT',
    title: 'Rule out a counting mistake',
    why: `Recount ${ingredient}. If the shelf matches the system, close the case as a count error.`,
    done: Boolean(actions.recount) || found.ruled.countError === 'RECHECKED',
    people: [],
  });

  if (found.suspicious > 0) {
    const recent = found.cells.slice(-6);
    const periods = new Set(recent.map((cell) => cell.period));
    const onePeriod = periods.size === 1 ? [...periods][0]!.toLowerCase() : null;
    const shifts = recent.map(
      (cell) =>
        `${dayLabel(cell.day, cell.weekday)}${onePeriod ? '' : ` (${cell.period.toLowerCase()})`}`,
    );
    steps.push({
      key: 'cctv',
      kind: 'CHECK',
      title: 'Check CCTV for those shifts',
      why: shifts.length
        ? `Look at the pass and the tables on ${names(shifts)}${onePeriod ? `, ${onePeriod}` : ''}.`
        : 'Look at the pass and the tables during the flagged voids.',
      done: ticked('cctv'),
      people: [],
    });
  }

  // Talk to whoever the voids tie to; without a pattern, to everyone the findings name.
  const talkTo = (
    found.tied.length ? found.tied.map((r) => r.person) : found.staff.map((r) => r.person)
  ).slice(0, 4);
  if (found.suspicious > 0 && talkTo.length) {
    const people = talkTo.map((p) => ({ ...p, done: ticked(`talk:${p.id}`) }));
    steps.push({
      key: 'talk',
      kind: 'TALK',
      title: `Talk to ${names(talkTo.map((p) => p.name))}`,
      why: 'Ask what happened to the voided dishes. Tick each person once you’ve spoken.',
      done: people.every((p) => p.done),
      people,
    });
  }

  if (found.pattern && found.tied.length) {
    // Voiders first: they pressed the button; captains after.
    const candidates = [...found.tied]
      .sort((a, b) => b.asVoider.voids - a.asVoider.voids)
      .map((r) => r.person);
    const people = candidates.map((p) => ({ ...p, done: input.restrictedUserIds.includes(p.id) }));
    const first = candidates[0]!;
    steps.push({
      key: 'restrict',
      kind: 'RESTRICT',
      title: `Tighten voids for ${first.name}`,
      why: 'For a while, voids after cooking by them need another manager to press void.',
      done: people.some((p) => p.done),
      people,
    });
  }

  if (found.ruled.supplier === 'NOT_RULED_OUT') {
    steps.push({
      key: 'supplier',
      kind: 'CHECK',
      title: 'Raise the short deliveries with the supplier',
      why: 'Compare what arrived with what was ordered and paid for, and ask for a credit note.',
      done: ticked('supplier'),
      people: [],
    });
  }

  if (found.ruled.waste !== 'LOGGED' || found.suspicious > 0) {
    steps.push({
      key: 'waste-log',
      kind: 'CHECK',
      title: 'Remind the kitchen to log waste',
      why: `Any ${ingredient} that’s thrown away or sent back gets logged as waste, with a photo.`,
      done: ticked('waste-log'),
      people: [],
    });
  }

  if (found.residual.reading === 'EVEN' && num(found.residual.residualPct) >= 50) {
    steps.push({
      key: 'recipe',
      kind: 'CHECK',
      title: 'Check portions against the recipe',
      why: `Weigh a few plates. If cooks use more ${ingredient} than the recipe says, fix the recipe or retrain.`,
      done: ticked('recipe'),
      people: [],
    });
  }

  steps.push({
    key: 'spot-count',
    kind: 'SPOT_COUNT',
    title: `Count ${ingredient} daily for a week`,
    why: 'It shows on every count sheet as “Due today”, so a repeat shows up in days, not weeks.',
    done: Boolean(actions.spotCount),
    people: [],
  });

  return steps;
}

/** Plain-tick step keys the briefing can suggest ("talk" is ticked per person). */
export const CHECK_STEP_KEYS = ['cctv', 'supplier', 'waste-log', 'recipe'] as const;
