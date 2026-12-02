import { type LossNarrative, lossNarrativeSchema } from '@rms/api-contract';

import type { CaseFindings } from './detection';

export type NarrativeValidationResult =
  { ok: true; narrative: LossNarrative } | { ok: false; reasons: string[] };

export type CountSummaryValidationResult =
  { ok: true; summary: string } | { ok: false; reasons: string[] };

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  thousand: 1000,
};

const TENS_WORDS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const ONES_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};

const WEEKDAYS_AND_MONTHS = new Set([
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
  'january',
  'february',
  'march',
  'april',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]);

const DOMAIN_CAPITALIZED_TERMS = new Set([
  'kg',
  'ml',
  'g',
  'l',
  'unit',
  'units',
  'gram',
  'grams',
  'litre',
  'litres',
  'liter',
  'liters',
  'rupees',
  'rupee',
  'rs',
  'inr',
  'kot',
  'kots',
  'bill',
  'bills',
  'void',
  'voids',
  'waste',
  'count',
  'counts',
  'receipt',
  'receipts',
  'po',
  'pos',
  'cash',
  'card',
  'upi',
  'online',
  'other',
  'lunch',
  'evening',
  'dinner',
  'breakfast',
  'morning',
  'afternoon',
  'night',
]);

const ALLOWED_SENTENCE_STARTERS = new Set([
  'a',
  'an',
  'the',
  'this',
  'that',
  'these',
  'those',
  'there',
  'here',
  'it',
  'they',
  'all',
  'no',
  'none',
  'both',
  'each',
  'every',
  'most',
  'some',
  'several',
  'many',
  'few',
  'half',
  'more',
  'less',
  'only',
  'even',
  'also',
  'still',
  'yet',
  'however',
  'therefore',
  'meanwhile',
  'additionally',
  'furthermore',
  'overall',
  'notably',
  'specifically',
  'across',
  'after',
  'before',
  'between',
  'during',
  'for',
  'from',
  'in',
  'into',
  'on',
  'over',
  'since',
  'through',
  'under',
  'until',
  'with',
  'without',
  'within',
  'while',
  'when',
  'where',
  'because',
  'although',
  'though',
  'despite',
  'unlike',
  'compared',
  'according',
  'based',
  'following',
  'pattern',
  'patterns',
  'stock',
  'inventory',
  'sales',
  'revenue',
  'cost',
  'food',
  'variance',
  'gap',
  'shortage',
  'surplus',
  'difference',
  'opening',
  'closing',
  'received',
  'actual',
  'theoretical',
  'usage',
  'consumption',
  'voided',
  'cancelled',
  'unpaid',
  'paid',
  'discount',
  'discounts',
  'discounted',
  'supplier',
  'suppliers',
  'purchase',
  'delivery',
  'deliveries',
  'order',
  'orders',
  'dish',
  'dishes',
  'item',
  'items',
  'kitchen',
  'bar',
  'staff',
  'team',
  'captain',
  'captains',
  'server',
  'servers',
  'manager',
  'managers',
  'chef',
  'cook',
  'person',
  'people',
  'shift',
  'shifts',
  'period',
  'periods',
  'day',
  'days',
  'week',
  'weeks',
  'month',
  'months',
  'monthly',
  'estimated',
  'estimate',
  'estimates',
  'baseline',
  'rate',
  'rates',
  'share',
  'counted',
  'recount',
  'recounts',
  'check',
  'checks',
  'checked',
  'review',
  'audit',
  'note',
  'data',
  'evidence',
  'findings',
  'summary',
  'analysis',
  'investigation',
  'observation',
  'resolution',
  'resolutions',
  'outcome',
  'outcomes',
  'explanation',
  'explanations',
  'portion',
  'portions',
  'portioning',
  'timing',
  'delay',
  'delays',
  'error',
  'errors',
  'mistake',
  'mistakes',
  'unexplained',
  'remaining',
  'residual',
  'suspicious',
  'innocent',
  'cooked',
  'served',
  'returned',
  'logged',
  'pending',
  'unresolved',
  'matched',
  'short',
  'higher',
  'lower',
  'elevated',
  'concentrated',
  'evenly',
  'unevenly',
  'normal',
  'unusual',
  'similar',
  'consistent',
  'record',
  'records',
  'total',
  'average',
  'cover',
  'covers',
  'guest',
  'guests',
  'table',
  'tables',
  'multiple',
  'single',
  'high',
  'low',
  'medium',
  'critical',
  'post',
  'recorded',
  'possible',
  'potential',
  'plausible',
  'alternative',
  'measurement',
  'entry',
  'unit',
  'units',
  'rushed',
  'busy',
  'service',
  'trim',
  'yield',
  'spoilage',
  'shrinkage',
  'highest',
  'recheck',
  'rechecking',
  'unbilled',
  'routine',
  'standard',
  'typical',
  'regular',
  'occasional',
  'minor',
  'major',
  'general',
  'extra',
  'excess',
  'unaccounted',
  'unrecorded',
  'unverified',
  'likely',
  'unlikely',
  'frequent',
  'repeated',
  'various',
  'different',
  'further',
  'moreover',
  'nevertheless',
  'nonetheless',
  'consequently',
  'accordingly',
  'alternatively',
  'conversely',
  'significantly',
  'ultimately',
  'initially',
  'subsequently',
  'recently',
  'currently',
  'previously',
  'earlier',
  'later',
  'finally',
  'lastly',
  'together',
  'combined',
  'individual',
  'separate',
  'specific',
  'exact',
  'approximate',
  'rough',
  'probable',
  'apparent',
  'evident',
  'clear',
  'unclear',
  'certain',
  'uncertain',
  'another',
  'lost',
  'wasted',
  'spoiled',
  'spilled',
  'dropped',
  'damaged',
  'expired',
  'raw',
  'prepared',
  'prepped',
  'billed',
  'charged',
  'refunded',
  'adjusted',
  'corrected',
  'verified',
  'confirmed',
  'reported',
  'entered',
  'submitted',
  'applied',
  'opened',
  'closed',
  'started',
  'finished',
  'completed',
  'delayed',
  'peak',
  'quiet',
  'slow',
  'large',
  'small',
  'significant',
  'notable',
  'noticeable',
  'marked',
  'sharp',
  'gradual',
  'steady',
  'inconsistent',
  'clustered',
  'isolated',
  'widespread',
  'broad',
  'narrow',
  'direct',
  'indirect',
  'primary',
  'secondary',
  'main',
  'key',
  'core',
  'sole',
  'double',
  'triple',
  'partial',
  'full',
  'complete',
  'incomplete',
  'minimal',
  'negligible',
  'substantial',
  'considerable',
  'moderate',
  'slight',
  'marginal',
  'mean',
  'median',
  'abnormal',
  'anomalous',
  'reduced',
  'increased',
  'decreased',
  'above',
  'below',
  'outside',
  'beyond',
  'near',
  'around',
  'about',
  'just',
  'often',
  'sometimes',
  'rarely',
  'seldom',
  'never',
  'always',
  'already',
  'too',
  'either',
  'much',
  'fewer',
  'fewest',
  'little',
  'least',
  'numerous',
]);

const ROUNDABLE_KEY_RE =
  /^(?:pct|gapPct|sharePct|variancePct|cashSharePct|residualPct|gapAmount|amount|monthlyFoodCost|monthlyUnbilled|perCoverFlagged|perCoverWindow)$/i;

const canonicalNum = (value: number): string => String(Number(value.toFixed(6)));

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type AllowedCatalog = {
  findingIds: Set<string>;
  numbers: Set<string>;
  roundedNumbers: Set<string>;
  recordLabels: Set<string>;
  recordCodesUpper: Set<string>;
  staffNamesLower: Set<string>;
  staffWordsLower: Set<string>;
  domainWordsLower: Set<string>;
  isoDates: Set<string>;
  phraseMasks: string[];
};

function addNumberValue(
  value: unknown,
  key: string,
  numbers: Set<string>,
  roundedNumbers: Set<string>,
): void {
  let num: number | null = null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    num = value;
  } else if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) num = parsed;
  }
  if (num === null) return;
  numbers.add(canonicalNum(num));
  numbers.add(canonicalNum(Math.abs(num)));
  if (ROUNDABLE_KEY_RE.test(key)) {
    roundedNumbers.add(canonicalNum(Math.round(num)));
    roundedNumbers.add(canonicalNum(Math.round(Math.abs(num))));
  }
}

function collectNumbers(
  value: unknown,
  key: string,
  numbers: Set<string>,
  roundedNumbers: Set<string>,
): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'number' || typeof value === 'string') {
    addNumberValue(value, key, numbers, roundedNumbers);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectNumbers(item, key, numbers, roundedNumbers);
    return;
  }
  if (typeof value === 'object') {
    for (const [childKey, childValue] of Object.entries(value)) {
      collectNumbers(childValue, childKey, numbers, roundedNumbers);
    }
  }
}

function addRecordLabel(
  label: string,
  recordLabels: Set<string>,
  recordCodesUpper: Set<string>,
): void {
  const trimmed = label.trim();
  if (!trimmed) return;
  recordLabels.add(trimmed);
  recordCodesUpper.add(trimmed.toUpperCase());
  // Extract embedded codes (e.g. "KOT K-221" and "K-221" from "Void · KOT K-221").
  const afterDot = trimmed.split('·').pop()?.trim();
  if (afterDot) {
    recordLabels.add(afterDot);
    recordCodesUpper.add(afterDot.toUpperCase());
  }
  const codeMatch = /\b([A-Z0-9]+(?:-[A-Z0-9]+)*-\d+)\b/i.exec(trimmed);
  if (codeMatch?.[1]) {
    recordCodesUpper.add(codeMatch[1].toUpperCase());
  }
}

function addWords(text: string | null | undefined, target: Set<string>): void {
  if (!text) return;
  for (const word of text.match(/[A-Za-z]+/g) ?? []) {
    target.add(word.toLowerCase());
  }
}

function buildCatalog(findings: CaseFindings): AllowedCatalog {
  const findingIds = new Set(findings.steps.map((s) => s.id));
  const numbers = new Set<string>();
  const roundedNumbers = new Set<string>();
  const recordLabels = new Set<string>();
  const recordCodesUpper = new Set<string>();
  const staffNamesLower = new Set<string>();
  const staffWordsLower = new Set<string>();
  const domainWordsLower = new Set<string>();
  const isoDates = new Set<string>();
  const phrases = new Set<string>();

  collectNumbers(findings.window.days, 'days', numbers, roundedNumbers);
  collectNumbers(findings.gap.quantity, 'quantity', numbers, roundedNumbers);
  collectNumbers(findings.gap.pct, 'pct', numbers, roundedNumbers);
  collectNumbers(findings.gap.amount, 'amount', numbers, roundedNumbers);
  collectNumbers(findings.estimates.monthlyFoodCost, 'monthlyFoodCost', numbers, roundedNumbers);
  collectNumbers(findings.estimates.monthlyUnbilled, 'monthlyUnbilled', numbers, roundedNumbers);

  for (const iso of [findings.window.start, findings.window.end]) {
    const day = iso.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) isoDates.add(day);
  }

  addWords(findings.ingredient.name, domainWordsLower);
  phrases.add(findings.ingredient.name);

  for (const person of findings.people) {
    staffNamesLower.add(person.name.trim().toLowerCase());
    addWords(person.name, staffWordsLower);
  }

  for (const step of findings.steps) {
    collectNumbers(step.numbers, step.type, numbers, roundedNumbers);
    for (const ref of step.records) {
      addRecordLabel(ref.label, recordLabels, recordCodesUpper);
    }
    const nums = step.numbers;
    if (step.type === 'salesJustify' && Array.isArray(nums.dishes)) {
      for (const dish of nums.dishes as { name?: string; variantName?: string | null }[]) {
        addWords(dish.name, domainWordsLower);
        addWords(dish.variantName, domainWordsLower);
        if (dish.name) phrases.add(dish.name);
        if (dish.variantName) phrases.add(dish.variantName);
      }
    }
    if (step.type === 'voidsAfterCooking' && Array.isArray(nums.voids)) {
      for (const v of nums.voids as {
        kot?: string;
        dish?: string;
        reason?: string;
        voidedBy?: string;
        captain?: string | null;
      }[]) {
        if (v.kot) addRecordLabel(v.kot, recordLabels, recordCodesUpper);
        addWords(v.dish, domainWordsLower);
        addWords(v.reason, domainWordsLower);
        if (v.dish) phrases.add(v.dish);
        if (v.reason) phrases.add(v.reason);
        if (v.voidedBy) {
          staffNamesLower.add(v.voidedBy.trim().toLowerCase());
          addWords(v.voidedBy, staffWordsLower);
        }
        if (v.captain) {
          staffNamesLower.add(v.captain.trim().toLowerCase());
          addWords(v.captain, staffWordsLower);
        }
      }
    }
    if (step.type === 'shiftConcentration') {
      if (Array.isArray(nums.cells)) {
        for (const cell of nums.cells as { day?: string; weekday?: string; period?: string }[]) {
          if (cell.day && /^\d{4}-\d{2}-\d{2}$/.test(cell.day)) isoDates.add(cell.day);
          addWords(cell.weekday, domainWordsLower);
          addWords(cell.period, domainWordsLower);
        }
      }
      if (Array.isArray(nums.topSlots)) {
        for (const slot of nums.topSlots as { weekday?: string; period?: string }[]) {
          addWords(slot.weekday, domainWordsLower);
          addWords(slot.period, domainWordsLower);
        }
      }
    }
    if (step.type === 'staffConcentration' && Array.isArray(nums.staff)) {
      for (const row of nums.staff as { person?: { name?: string } }[]) {
        if (row.person?.name) {
          staffNamesLower.add(row.person.name.trim().toLowerCase());
          addWords(row.person.name, staffWordsLower);
        }
      }
    }
    if (step.type === 'billPatterns') {
      if (Array.isArray(nums.cookedNotPaid)) {
        for (const b of nums.cookedNotPaid as { bill?: string }[]) {
          if (b.bill) addRecordLabel(b.bill, recordLabels, recordCodesUpper);
        }
      }
      if (nums.paymentMethods && typeof nums.paymentMethods === 'object') {
        for (const method of Object.keys(nums.paymentMethods)) {
          addWords(method, domainWordsLower);
        }
      }
    }
    if (step.type === 'discounts' && Array.isArray(nums.byActor)) {
      for (const actor of nums.byActor as { name?: string }[]) {
        if (actor.name) {
          staffNamesLower.add(actor.name.trim().toLowerCase());
          addWords(actor.name, staffWordsLower);
        }
      }
    }
    if (step.type === 'resolutions' && nums.resolvers && typeof nums.resolvers === 'object') {
      for (const name of Object.keys(nums.resolvers)) {
        staffNamesLower.add(name.trim().toLowerCase());
        addWords(name, staffWordsLower);
      }
    }
  }

  const phraseMasks = [...phrases]
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && (/\d/.test(p) || /[A-Z]/.test(p)))
    .sort((a, b) => b.length - a.length);

  return {
    findingIds,
    numbers,
    roundedNumbers,
    recordLabels,
    recordCodesUpper,
    staffNamesLower,
    staffWordsLower,
    domainWordsLower,
    isoDates,
    phraseMasks,
  };
}

function maskSpan(chars: string[], start: number, length: number): void {
  for (let i = start; i < start + length; i += 1) {
    chars[i] = ' ';
  }
}

function parseNumericToken(raw: string): number {
  return Number(raw.replace(/,/g, ''));
}

function isAllowedNum(value: number, catalog: AllowedCatalog, allowRounded = false): boolean {
  if (!Number.isFinite(value)) return false;
  const key = canonicalNum(value);
  if (catalog.numbers.has(key)) return true;
  return allowRounded && catalog.roundedNumbers.has(key);
}

const RECORD_LABEL_RE =
  /\b(?:(?:Void|Waste)\s*·\s*KOT(?:\s+[A-Z0-9]+(?:-[A-Z0-9]+)*|-[A-Z0-9]+)|KOT(?:-[A-Z0-9]+|\s+[A-Z]+(?:-[A-Z0-9]+)+|\s+\d+)|Bill\s+[A-Z0-9]+(?:-[A-Z0-9]+)+|(?:CS|GRN|BILL|INV|PO|LD|K|B)(?:-[A-Z0-9]+)*-\d+)\b/g;
const ISO_DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/g;
const TIME_RE = /\b(?:\d{1,2}:\d{2}(?:\s*(?:am|pm|hrs))?|\d{1,2}\s*(?:am|pm))\b/gi;
const UNIT_QTY_RE = /\b(-?\d[\d,]*(?:\.\d+)?)\s*(kg|g|grams?|l|litres?|liters?|ml|units?)\b/gi;
const CURRENCY_RE = /(?:₹|Rs\.?|INR)\s*(-?\d[\d,]*(?:\.\d+)?)/gi;
const PCT_RE = /(-?\d[\d,]*(?:\.\d+)?)\s*%/g;
const PLAIN_NUM_RE = /\b(\d[\d,]*(?:\.\d+)?)\b/g;
const COMPOUND_WORD_RE =
  /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[-\s](one|two|three|four|five|six|seven|eight|nine)\b/gi;
const NUMBER_WORD_RE = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'gi');
const CAPITALIZED_WORD_RE = /\b([A-Z][a-z]+)\b/g;

/**
 * Ordinary words a narrative sentence or explanation often opens with (beyond the base list).
 * Opening words are capitalised, so without these "Shortages were…" reads like a name.
 */
const NARRATIVE_STARTERS = new Set([
  'initial',
  'extended',
  'operational',
  'shortages',
  'shortfall',
  'shortfalls',
  'losses',
  'loss',
  'unrecorded',
  'unlogged',
  'untracked',
  'unresolved',
  'missed',
  'manual',
  'possible',
  'likely',
  'portion',
  'portions',
  'portioning',
  'prep',
  'preparation',
  'spoilage',
  'spillage',
  'breakage',
  'theft',
  'errors',
  'error',
  'mistakes',
  'mistake',
  'miscounts',
  'miscount',
  'delays',
  'delay',
  'service',
  'busy',
  'peak',
  'late',
  'early',
  'long',
  'slow',
  'high',
  'low',
  'large',
  'small',
  'recent',
  'repeated',
  'frequent',
  'regular',
  'normal',
  'unusual',
  'similar',
  'separate',
  'single',
  'multiple',
  'other',
  'another',
  'further',
  'recount',
  'recounts',
  'counting',
  'supplier',
  'vendor',
  'guest',
  'guests',
  'customer',
  'customers',
  'table',
  'tables',
  'shift',
  'shifts',
  'week',
  'weeks',
  'day',
  'days',
  'review',
  'check',
  'confirm',
  'compare',
  'consider',
  'verify',
  'none',
  'nothing',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'such',
  'what',
  'which',
  'if',
  'as',
  'at',
  'by',
  'to',
  'not',
  'please',
  'net',
  'total',
  'combined',
  'together',
  'remaining',
  'residual',
  'unexplained',
  'explained',
]);

/**
 * Endings of everyday English words that names rarely have, checked only on sentence openers.
 * Kept away from common name endings (-al, -ant, -ed alone, -sh, -an, -it, -esh), so "Kunal",
 * "Prashant", "Javed" or "Ramesh" opening a sentence is still rejected.
 */
const ENGLISH_WORD_ENDING_RE =
  /(?:tion|sion|ment|ness|ing|able|ible|ous|ful|less|ive|ity|ly|ional|ial|ual|ical|ary|ory|ery|ance|ence|ancy|ency|age|ages|ure|ures|ies|ise|ize|ised|ized|ward|wards|ated|cted|ided|nded|rted|sted|ered|ened|lled|ght|ship|ism|ist|ists)$/;
/** Plurals: a consonant + s, or -es after a consonant ("Shortages", "Delays" is a starter). */
const ENGLISH_PLURAL_RE = /(?:[bcdfgklmnprtvwz]s|[^aeiou]es)$/;

function looksLikeEnglishWord(lower: string): boolean {
  if (/(?:tion|sion|ment|ness|ing|able|ible|ous|ful|less|ive|ity|ly)$/.test(lower)) return true;
  if (lower.length < 5) return false;
  return ENGLISH_WORD_ENDING_RE.test(lower) || (lower.length >= 6 && ENGLISH_PLURAL_RE.test(lower));
}

function validateText(
  text: string,
  allowedBaseUnits: ReadonlySet<string>,
  catalog: AllowedCatalog,
  reasons: string[],
): void {
  const chars = [...text];

  // 1. Record labels (check and mask so their embedded digits are not parsed as quantities).
  for (const match of text.matchAll(RECORD_LABEL_RE)) {
    const label = match[0];
    if (!catalog.recordLabels.has(label) && !catalog.recordCodesUpper.has(label.toUpperCase())) {
      reasons.push(`Unknown record label: ${label}`);
    }
    maskSpan(chars, match.index, label.length);
  }

  // 2. ISO dates.
  let working = chars.join('');
  for (const match of working.matchAll(ISO_DATE_RE)) {
    const date = match[0];
    if (!catalog.isoDates.has(date)) {
      reasons.push(`Unknown date: ${date}`);
    }
    maskSpan(chars, match.index, date.length);
  }

  // 3. Clock times (CaseFindings carries service periods & minute deltas, never clock times).
  working = chars.join('');
  for (const match of working.matchAll(TIME_RE)) {
    reasons.push(`Unknown time: ${match[0]}`);
    maskSpan(chars, match.index, match[0].length);
  }

  // 4. Known dish names, ingredient name and void reasons (so e.g. "Paneer 65" does not trip 65).
  working = chars.join('');
  for (const phrase of catalog.phraseMasks) {
    const re = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, 'gi');
    for (const match of working.matchAll(re)) {
      maskSpan(chars, match.index, match[0].length);
    }
    working = chars.join('');
  }

  // 5. Quantity with units (kg / g / L / ml / units).
  working = chars.join('');
  for (const match of working.matchAll(UNIT_QTY_RE)) {
    const value = parseNumericToken(match[1]!);
    const unit = match[2]!.toLowerCase();
    let ok = false;
    if (unit === 'kg' && allowedBaseUnits.has('G')) {
      ok = isAllowedNum(value * 1000, catalog);
    } else if (
      (unit === 'g' || unit === 'gram' || unit === 'grams') &&
      allowedBaseUnits.has('G')
    ) {
      ok = isAllowedNum(value, catalog);
    } else if (
      (unit === 'l' ||
        unit === 'litre' ||
        unit === 'litres' ||
        unit === 'liter' ||
        unit === 'liters') &&
      allowedBaseUnits.has('ML')
    ) {
      ok = isAllowedNum(value * 1000, catalog);
    } else if (unit === 'ml' && allowedBaseUnits.has('ML')) {
      ok = isAllowedNum(value, catalog);
    } else if ((unit === 'unit' || unit === 'units') && allowedBaseUnits.has('UNIT')) {
      ok = isAllowedNum(value, catalog);
    }
    if (!ok) {
      reasons.push(`Unknown quantity: ${match[0]}`);
    }
    maskSpan(chars, match.index, match[0].length);
  }

  // 6. Currency amounts (₹ / Rs / INR).
  working = chars.join('');
  for (const match of working.matchAll(CURRENCY_RE)) {
    const value = parseNumericToken(match[1]!);
    if (!isAllowedNum(value, catalog, true)) {
      reasons.push(`Unknown amount: ${match[0]}`);
    }
    maskSpan(chars, match.index, match[0].length);
  }

  // 7. Percentages (%).
  working = chars.join('');
  for (const match of working.matchAll(PCT_RE)) {
    const value = parseNumericToken(match[1]!);
    if (!isAllowedNum(value, catalog, true)) {
      reasons.push(`Unknown percentage: ${match[0]}`);
    }
    maskSpan(chars, match.index, match[0].length);
  }

  // 8. Remaining bare digits.
  working = chars.join('');
  for (const match of working.matchAll(PLAIN_NUM_RE)) {
    const value = parseNumericToken(match[1]!);
    if (!isAllowedNum(value, catalog, false)) {
      reasons.push(`Unknown number: ${match[1]}`);
    }
    maskSpan(chars, match.index, match[0].length);
  }

  // 9. Number words (ignore the pronoun phrase "no one").
  working = chars.join('');
  for (const match of working.matchAll(/\bno\s+one\b/gi)) {
    maskSpan(chars, match.index, match[0].length);
  }
  working = chars.join('');
  for (const match of working.matchAll(COMPOUND_WORD_RE)) {
    const value =
      (TENS_WORDS[match[1]!.toLowerCase()] ?? 0) + (ONES_WORDS[match[2]!.toLowerCase()] ?? 0);
    if (!isAllowedNum(value, catalog, false)) {
      reasons.push(`Unknown number word: ${match[0]}`);
    }
    maskSpan(chars, match.index, match[0].length);
  }
  working = chars.join('');
  for (const match of working.matchAll(NUMBER_WORD_RE)) {
    const value = NUMBER_WORDS[match[1]!.toLowerCase()];
    if (value === undefined || !isAllowedNum(value, catalog, false)) {
      reasons.push(`Unknown number word: ${match[0]}`);
    }
    maskSpan(chars, match.index, match[0].length);
  }

  // 10. Capitalized words that could be hallucinated staff names.
  working = chars.join('');
  for (const match of working.matchAll(CAPITALIZED_WORD_RE)) {
    const word = match[1]!;
    const lower = word.toLowerCase();
    if (
      catalog.staffWordsLower.has(lower) ||
      catalog.domainWordsLower.has(lower) ||
      WEEKDAYS_AND_MONTHS.has(lower) ||
      DOMAIN_CAPITALIZED_TERMS.has(lower)
    ) {
      continue;
    }
    const before = working.slice(0, match.index);
    const sentenceStart = before.trim().length === 0 || /[.!?]\s+$/.test(before);
    if (
      sentenceStart &&
      (ALLOWED_SENTENCE_STARTERS.has(lower) ||
        NARRATIVE_STARTERS.has(lower) ||
        looksLikeEnglishWord(lower))
    ) {
      continue;
    }
    reasons.push(`Unknown name or term: ${word}`);
  }
}

/**
 * Verifies an AI-generated loss narrative against frozen `CaseFindings` (REST-94 plan §7).
 * Rejects unknown finding IDs, invented numbers (digits, %, ₹, kg/g/L/ml, number words, times),
 * unknown dates, unknown record labels, and unknown staff names.
 */
export function validateNarrative(raw: unknown, findings: CaseFindings): NarrativeValidationResult {
  const parsed = lossNarrativeSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, reasons: ['Narrative does not match the required schema'] };
  }
  const narrative = parsed.data;
  const reasons: string[] = [];
  if (!narrative.headline.trim()) reasons.push('Headline is empty');
  if (narrative.steps.length === 0) reasons.push('Narrative steps are empty');

  const catalog = buildCatalog(findings);
  for (const step of narrative.steps) {
    if (!catalog.findingIds.has(step.findingId)) {
      reasons.push(`Unknown findingId: ${step.findingId}`);
    }
    if (!step.sentence.trim()) {
      reasons.push(`Empty sentence for ${step.findingId}`);
    }
  }

  const allowedBaseUnits = new Set([findings.ingredient.baseUnit]);
  const texts = [
    narrative.headline,
    ...narrative.steps.map((s) => s.sentence),
    ...narrative.innocentExplanations,
  ];
  for (const text of texts) {
    validateText(text, allowedBaseUnits, catalog, reasons);
  }

  return reasons.length ? { ok: false, reasons } : { ok: true, narrative };
}

function mergeCatalogs(casesFindings: CaseFindings[], extraNumbers: number[] = []): AllowedCatalog {
  const catalogs = casesFindings.map(buildCatalog);
  const union = (pick: (c: AllowedCatalog) => Set<string>): Set<string> => {
    const out = new Set<string>();
    for (const c of catalogs) for (const item of pick(c)) out.add(item);
    return out;
  };
  const numbers = union((c) => c.numbers);
  const roundedNumbers = union((c) => c.roundedNumbers);
  for (const num of extraNumbers) {
    collectNumbers(num, 'summary', numbers, roundedNumbers);
  }
  const phraseMasks = [...new Set(catalogs.flatMap((c) => c.phraseMasks))].sort(
    (a, b) => b.length - a.length,
  );
  return {
    findingIds: union((c) => c.findingIds),
    numbers,
    roundedNumbers,
    recordLabels: union((c) => c.recordLabels),
    recordCodesUpper: union((c) => c.recordCodesUpper),
    staffNamesLower: union((c) => c.staffNamesLower),
    staffWordsLower: union((c) => c.staffWordsLower),
    domainWordsLower: union((c) => c.domainWordsLower),
    isoDates: union((c) => c.isoDates),
    phraseMasks,
  };
}

/**
 * Verifies a count-level combined AI summary against the merged `CaseFindings` of all critical
 * cases in the count. Reuses `validateText` so it only cites numbers, dates, record labels, and
 * staff names present in the provided findings.
 */
export function validateCountSummary(
  raw: unknown,
  casesFindings: CaseFindings[],
  extraNumbers: number[] = [],
): CountSummaryValidationResult {
  if (
    !raw ||
    typeof raw !== 'object' ||
    typeof (raw as { summary?: unknown }).summary !== 'string'
  ) {
    return { ok: false, reasons: ['Count summary does not match the required schema'] };
  }
  const summary = (raw as { summary: string }).summary.trim();
  if (!summary) {
    return { ok: false, reasons: ['Count summary is empty'] };
  }
  if (casesFindings.length === 0) {
    return { ok: false, reasons: ['No case findings provided'] };
  }

  const catalog = mergeCatalogs(casesFindings, extraNumbers);
  const allowedBaseUnits = new Set(casesFindings.map((f) => f.ingredient.baseUnit));
  const reasons: string[] = [];
  validateText(summary, allowedBaseUnits, catalog, reasons);
  return reasons.length ? { ok: false, reasons } : { ok: true, summary };
}
