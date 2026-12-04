import {
  type AiProvider,
  type AiRequest,
  type AiStreamChunk,
  AiStreamInterruptedError,
  AiUnavailableError,
  type AiUsage,
  collectStream,
} from './ai-provider';

/*
 * Canned AI output for development, CI, tests and offline sales demos. Streams the JSON in small
 * chunks with delays so the live row-by-row UI behaves as it will with a real model. All names,
 * GSTINs and numbers are fictional demo data.
 */

export type FakeScenario = 'ok' | 'unreadable' | 'partial' | 'unavailable' | 'flaky';

type FakeRow = [
  name: string,
  diet: string,
  price: string | null,
  category: string,
  extra?: Record<string, unknown>,
];

const MENU_PAGES: FakeRow[][] = [
  [
    ['Paneer Tikka', 'VEG', '280', 'Starters', { originalName: 'पनीर टिक्का' }],
    ['Chilli Paneer Dry', 'VEG', '260', 'Starters'],
    [
      'Veg Manchurian',
      'VEG',
      '220',
      'Starters',
      {
        confidence: 58,
        issues: ['Price read as "2Z0". Suggested ₹220.'],
        rawText: 'Veg Manchurian ...... 2Z0',
      },
    ],
    ['Hara Bhara Kebab', 'VEG', '240', 'Starters', { originalName: 'हरा भरा कबाब' }],
    [
      'Chicken Tikka',
      'NON_VEG',
      null,
      'Starters',
      {
        variants: [
          { name: 'Half', price: '180' },
          { name: 'Full', price: '320' },
        ],
        confidence: 69,
        issues: ['Half price is smudged. Suggested Half ₹180, Full ₹320.'],
        rawText: 'Chicken Tikka H 1?0 F 320',
      },
    ],
    [
      'Egg Bhurji',
      'EGG',
      '160',
      'Starters',
      { confidence: 68, issues: ['Marker looks Non-veg. Dish name says egg. Suggested Egg.'] },
    ],
    ['Paneer Tikka (Tandoori)', 'VEG', '290', 'Starters'],
    ['Crispy Corn', 'VEG', '210', 'Starters'],
  ],
  [
    ['Dal Makhani', 'VEG', '240', 'Main Course', { originalName: 'दाल मखनी' }],
    ['Paneer Butter Masala', 'VEG', '290', 'Main Course'],
    [
      'Butter Chicken',
      'NON_VEG',
      null,
      'Main Course',
      {
        variants: [
          { name: 'Half', price: '220' },
          { name: 'Full', price: '340' },
        ],
      },
    ],
    ['Mutton Rogan Josh', 'NON_VEG', '420', 'Main Course'],
    ['Egg Curry', 'EGG', '190', 'Main Course'],
    ['Chicken Biryani', 'NON_VEG', '310', 'Main Course'],
    ['Palak Paneer', 'VEG', '280', 'Main Course'],
    ['Kadai Paneer', 'VEG', '290', 'Main Course'],
  ],
  [
    ['Butter Naan', 'VEG', '60', 'Breads & Rice'],
    [
      'Tandoori Roti',
      'VEG',
      '25',
      'Breads & Rice',
      {
        confidence: 64,
        issues: ['Price read as "2S". Suggested ₹25.'],
        rawText: 'Tandoori Roti ..... 2S',
      },
    ],
    [
      'Jeera Rice',
      'VEG',
      '140',
      'Breads & Rice',
      { confidence: 62, issues: ['Price read as "14O". Suggested ₹140.'] },
    ],
    [
      'Misal Pav',
      'VEG',
      '120',
      'Breads & Rice',
      {
        originalName: 'मिसळ पाव',
        confidence: 66,
        issues: ['Veg or egg? Marker is unclear in the photo. Suggested Veg.'],
      },
    ],
    ['Garlic Naan', 'VEG', '80', 'Breads & Rice'],
    ['Veg Biryani', 'VEG', '240', 'Breads & Rice'],
  ],
  [
    ['Masala Chai', 'VEG', '40', 'Drinks'],
    [
      'Sweet Lassi',
      'VEG',
      '90',
      'Drinks',
      { confidence: 73, issues: ['Category unclear: Drinks or Desserts? Suggested Drinks.'] },
    ],
    [
      'Fresh Lime Soda',
      'VEG',
      '70',
      'Drinks',
      { confidence: 71, issues: ['Type unclear. Suggested BAR (drinks counter).'] },
    ],
    ['Bottled Water', 'VEG', '20', 'Drinks'],
    ['Gulab Jamun', 'VEG', '90', 'Desserts'],
    ['Rasmalai', 'VEG', '110', 'Desserts'],
  ],
];
const PAGE_TITLES = ['Starters', 'Main Course', 'Breads & Rice', 'Drinks & Desserts'];

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    });
  });

function pageOf(prompt: string): { page: number; pages: number } {
  const match = /page (\d+) of (\d+)/.exec(prompt);
  return { page: Number(match?.[1] ?? 1), pages: Number(match?.[2] ?? 1) };
}

function menuRow(
  [name, diet, price, category, extra = {}]: FakeRow,
  index: number,
): Record<string, unknown> {
  const y = 120 + index * 95;
  return {
    kind: 'dish',
    category,
    type: category === 'Drinks' ? 'BAR' : 'FOOD',
    name,
    originalName: null,
    diet,
    price,
    variants: [],
    description: null,
    confidence: 88 + ((index * 7) % 12),
    issues: [],
    rawText: `${name} ...... ${price ?? ''}`,
    box: [y, 60, y + 60, 940],
    ...extra,
  };
}

function menuPage(prompt: string, scenario: FakeScenario): Record<string, unknown> {
  const { page } = pageOf(prompt);
  if (scenario === 'unreadable' || (scenario === 'partial' && page === 2)) {
    return { documentType: 'menu', quality: 'blurry', title: null, rows: [] };
  }
  const rows = (MENU_PAGES[(page - 1) % MENU_PAGES.length] ?? []).map(menuRow);
  if (page === 1) {
    rows.push({
      kind: 'note',
      category: '',
      type: 'FOOD',
      name: '★ All prices inclusive of taxes ★',
      originalName: null,
      diet: 'UNKNOWN',
      price: null,
      variants: [],
      description: null,
      confidence: 95,
      issues: [],
      rawText: '★ All prices inclusive of taxes ★',
      box: [930, 200, 970, 800],
    });
    rows.unshift({
      kind: 'header',
      category: '',
      type: 'FOOD',
      name: 'स्टार्टर्स / STARTERS',
      originalName: null,
      diet: 'UNKNOWN',
      price: null,
      variants: [],
      description: null,
      confidence: 96,
      issues: [],
      rawText: 'स्टार्टर्स / STARTERS',
      box: [60, 300, 100, 700],
    });
  }
  return {
    documentType: 'menu',
    quality: 'ok',
    title: PAGE_TITLES[(page - 1) % PAGE_TITLES.length],
    rows,
  };
}

function invoicePage(prompt: string, scenario: FakeScenario): Record<string, unknown> {
  const { page } = pageOf(prompt);
  if (scenario === 'unreadable' || (scenario === 'partial' && page === 2)) {
    return { documentType: 'invoice', quality: 'blurry', title: null, header: null, lines: [] };
  }
  const lines = [
    ['AMUL PANEER 1KG', 'Amul Paneer', '0406', '5', '1', 'KG', '418.00', '2090.00'],
    ['AMUL BUTTER 500G', 'Amul Butter', '0405', '4', '500', 'G', '290.00', '1160.00'],
    ['FRESH CREAM 1L', 'Fresh Cream', '0401', '3', '1', 'L', '245.00', '735.00'],
    ['FORTUNE SUNFLOWER OIL 15L', 'Sunflower Oil', '1512', '1', '15', 'L', '1980.00', '1980.00'],
    ['CASHEW W320 1KG', 'Cashew', '0801', '2', '1', 'KG', '780.00', '1560.00'],
    ['AASHIRVAAD ATTA 10KG', 'Atta', '1101', '2', '10', 'KG', '430.00', '860.00'],
    ['INDIA GATE BASMATI 5KG', 'Basmati Rice', '1006', '3', '5', 'KG', '475.00', '1425.00'],
    ['HUNG CURD 1KG', 'Hung Curd', '0403', '4', '1', 'KG', '66.00', '264.00'],
    ['MDH GARAM MASALA 500G', 'Garam Masala', '0910', '2', '500', 'G', '310.00', '620.00'],
  ].map(([rawText, description, hsn, quantity, packSize, packUnit, unitRate, amount], index) => ({
    rawText,
    description,
    hsn,
    quantity,
    packSize,
    packUnit,
    unitRate,
    amount,
    batchNumber: index === 0 ? 'AP2611' : null,
    expiryDate: index === 0 ? '2026-12-08' : null,
    confidence: index === 4 ? 72 : 93,
    box: [300 + index * 50, 40, 340 + index * 50, 960],
  }));
  // Lines 10,694 + CGST 2.5% 267.35 + SGST 2.5% 267.35 + round-off 0.30 = 11,229.00
  return {
    documentType: 'invoice',
    quality: 'ok',
    title: 'Tax Invoice',
    header: {
      supplierName: 'Shree Ganesh Dairy & Provisions',
      supplierGstin: '27ABCDE1234F1Z5',
      invoiceNumber: 'SGD/2611/0427',
      invoiceDate: '2026-11-24',
      subtotal: '10694.00',
      cgst: '267.35',
      sgst: '267.35',
      igst: null,
      roundOff: '0.30',
      total: '11229.00',
      confidence: 94,
    },
    lines,
  };
}

const RECIPE_HINTS: [RegExp, [string, string, string][]][] = [
  [
    /paneer/i,
    [
      ['Paneer', '150', 'G'],
      ['Onion', '40', 'G'],
      ['Tomato', '50', 'G'],
      ['Cooking oil', '15', 'ML'],
      ['Garam masala', '3', 'G'],
    ],
  ],
  [
    /chicken/i,
    [
      ['Chicken boneless', '200', 'G'],
      ['Hung curd', '40', 'G'],
      ['Ginger-garlic paste', '15', 'G'],
      ['Cooking oil', '15', 'ML'],
      ['Tandoori masala', '8', 'G'],
    ],
  ],
  [
    /mutton/i,
    [
      ['Mutton', '200', 'G'],
      ['Onion', '60', 'G'],
      ['Curd', '40', 'G'],
      ['Ghee', '15', 'G'],
      ['Kashmiri chilli powder', '5', 'G'],
    ],
  ],
  [
    /egg/i,
    [
      ['Egg', '3', 'UNIT'],
      ['Onion', '40', 'G'],
      ['Tomato', '40', 'G'],
      ['Cooking oil', '10', 'ML'],
    ],
  ],
  [
    /dal/i,
    [
      ['Black lentils', '60', 'G'],
      ['Butter', '20', 'G'],
      ['Cream', '25', 'ML'],
      ['Tomato puree', '60', 'G'],
    ],
  ],
  [
    /naan|roti|paratha/i,
    [
      ['Atta', '80', 'G'],
      ['Hung curd', '15', 'G'],
      ['Butter', '8', 'G'],
    ],
  ],
  [
    /rice|biryani|pulao/i,
    [
      ['Basmati rice', '120', 'G'],
      ['Ghee', '10', 'G'],
      ['Cumin seeds', '2', 'G'],
    ],
  ],
  [
    /chai|tea/i,
    [
      ['Milk', '100', 'ML'],
      ['Tea leaves', '4', 'G'],
      ['Sugar', '12', 'G'],
    ],
  ],
  [
    /lassi/i,
    [
      ['Curd', '200', 'G'],
      ['Sugar', '25', 'G'],
    ],
  ],
  [
    /lime soda/i,
    [
      ['Lemon', '1', 'UNIT'],
      ['Soda', '250', 'ML'],
      ['Sugar', '15', 'G'],
    ],
  ],
  [
    /manchurian|corn|chilli/i,
    [
      ['Cabbage', '80', 'G'],
      ['Cornflour', '20', 'G'],
      ['Soy sauce', '10', 'ML'],
      ['Cooking oil', '30', 'ML'],
    ],
  ],
  [
    /gulab|rasmalai|dessert/i,
    [
      ['Khoya', '40', 'G'],
      ['Sugar', '40', 'G'],
      ['Ghee', '20', 'G'],
    ],
  ],
];

type NarrativeFindings = {
  ingredient: { name: string; baseUnit: 'G' | 'ML' | 'UNIT' };
  window: { days: number };
  gap: { quantity: string; pct: string | null; amount: string | null };
  steps: {
    id: string;
    type: string;
    numbers: Record<string, unknown>;
    records: { type: string; id: string; label: string }[];
  }[];
};

function formatFindingQty(raw: unknown, unit: 'G' | 'ML' | 'UNIT'): string {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n)) return '0';
  if (unit === 'G' || unit === 'ML') {
    const bigUnit = unit === 'G' ? 'kg' : 'L';
    const smallUnit = unit === 'G' ? 'g' : 'ml';
    const scaled = Number((n / 1000).toFixed(3));
    if (Math.abs(n) >= 1000 && Math.abs(scaled * 1000 - n) < 1e-6) {
      return `${scaled} ${bigUnit}`;
    }
    return `${Number(n.toFixed(3))} ${smallUnit}`;
  }
  return `${Number(n.toFixed(3))} ${Math.abs(n) === 1 ? 'unit' : 'units'}`;
}

function lossNarrative(prompt: string): Record<string, unknown> {
  const start = prompt.indexOf('{');
  const findings = (start >= 0 ? JSON.parse(prompt.slice(start)) : {}) as NarrativeFindings;
  const unit = findings.ingredient?.baseUnit ?? 'G';
  const name = findings.ingredient?.name ?? 'Ingredient';
  const fmt = (value: unknown) => formatFindingQty(value, unit);
  const byType = new Map((findings.steps ?? []).map((s) => [s.type, s]));

  const f1 = byType.get('stockMath');
  const f4 = byType.get('voidsAfterCooking');
  const f5 = byType.get('voidShareOfGap');
  const f6 = byType.get('shiftConcentration');
  const f7 = byType.get('staffConcentration');
  const f11 = byType.get('residualSpread');
  const f12 = byType.get('ruledOut');

  const suspiciousVoids = Number(f5?.numbers.suspiciousVoids ?? 0);
  const sharePct = Number(f5?.numbers.sharePct ?? 0);
  const staff = Array.isArray(f7?.numbers.staff)
    ? (f7.numbers.staff as {
        person: { name: string };
        sharePct: number;
        windowPerWeek: number;
        baselinePerWeek: number;
      }[])
    : [];
  const topSlots = Array.isArray(f6?.numbers.topSlots)
    ? (f6.numbers.topSlots as {
        weekday: string;
        period: string;
        usage: string;
        sharePct: number;
      }[])
    : [];

  const gapText = `${fmt(findings.gap?.quantity)} short${findings.gap?.pct ? ` (${findings.gap.pct}%)` : ''}`;
  const slotSummary = topSlots.length
    ? ` on ${topSlots.map((s) => `${s.weekday} ${s.period}`).join(' and ')}`
    : '';
  const headline =
    suspiciousVoids > 0 && staff[0]
      ? `${name} is ${gapText}; ${suspiciousVoids} post-cooking voids (${sharePct}% of the gap) show a pattern linked to ${staff[0].person.name}${slotSummary}, for your review.`
      : suspiciousVoids > 0
        ? `${name} is ${gapText}; ${suspiciousVoids} post-cooking voids account for ${sharePct}% of the gap, for your review.`
        : `${name} is ${gapText} over ${findings.window?.days ?? 0} days, for your review.`;

  const steps = (findings.steps ?? []).map((step) => {
    const n = step.numbers;
    switch (step.type) {
      case 'stockMath': {
        const prev = step.records[0]?.label ?? '';
        const curr = step.records[1]?.label ?? '';
        const countRange = prev && curr ? `Count ${prev} to ${curr}: ` : '';
        return {
          findingId: step.id,
          sentence: `${countRange}opening ${fmt(n.opening)} + received ${fmt(n.received)} - waste ${fmt(n.waste)} - closing ${fmt(n.closing)} = ${fmt(n.actual)} actual vs ${fmt(n.theoretical)} theoretical (${fmt(n.gap)} shortage${n.gapAmount ? `, ₹${n.gapAmount}` : ''}).`,
        };
      }
      case 'salesJustify':
        return {
          findingId: step.id,
          sentence: `Recorded sales used ${fmt(n.theoretical)} across ${n.kots} KOTs, ${n.orders} orders and ${n.bills} bills.`,
        };
      case 'supplierMatch': {
        const labels = step.records.map((r) => r.label).join(', ');
        if (Number(n.receipts ?? 0) === 0) {
          return {
            findingId: step.id,
            sentence: 'No supplier receipts were recorded in this window.',
          };
        }
        return {
          findingId: step.id,
          sentence: n.ruledOut
            ? `All ${n.receipts} supplier receipts (${labels}) matched their purchase orders for ${fmt(n.received)} received.`
            : `${n.receipts} supplier receipts (${labels}) brought ${fmt(n.received)}: ${n.matched} matched, ${n.short} short, ${n.over} over, ${n.noPo} without a PO.`,
        };
      }
      case 'voidsAfterCooking': {
        const voids = Array.isArray(n.voids)
          ? (n.voids as { kot: string; dish: string; usage: string }[])
          : [];
        if (Number(n.count ?? 0) === 0) {
          return {
            findingId: step.id,
            sentence: `No voids after cooking touched ${name} in this window.`,
          };
        }
        const sample = voids
          .slice(0, 3)
          .map((v) => `${v.kot} (${v.dish}, ${fmt(v.usage)})`)
          .join(', ');
        return {
          findingId: step.id,
          sentence: `${n.count} voids after cooking touched ${name} (${fmt(n.usage)} total)${sample ? `, including ${sample}` : ''}.`,
        };
      }
      case 'voidShareOfGap':
        return {
          findingId: step.id,
          sentence: `${n.suspiciousVoids} unresolved or served-elsewhere voids total ${fmt(n.suspiciousUsage)}, representing ${n.sharePct}% of the ${fmt(n.gap)} gap.`,
        };
      case 'shiftConcentration':
        return {
          findingId: step.id,
          sentence: topSlots.length
            ? `Suspicious voids were concentrated in ${topSlots.map((s) => `${s.weekday} ${s.period} (${fmt(s.usage)}, ${s.sharePct}%)`).join(' and ')}, accounting for ${n.topSlotsSharePct}% of voided usage.`
            : 'No shift concentration in suspicious voids was observed.',
        };
      case 'staffConcentration':
        return {
          findingId: step.id,
          sentence: staff[0]
            ? `Highest share is linked to ${staff[0].person.name} (${staff[0].sharePct}% of suspicious usage; ${staff[0].windowPerWeek}/week vs ${staff[0].baselinePerWeek}/week over the ${n.baselineWeeks}-week baseline).`
            : 'No staff voids after cooking were recorded for this ingredient.',
        };
      case 'billPatterns': {
        const cookedNotPaid = Array.isArray(n.cookedNotPaid)
          ? (n.cookedNotPaid as { bill: string }[])
          : [];
        const perCover = n.perCoverFlagged
          ? `; ₹${n.perCoverFlagged} per cover vs ₹${n.perCoverWindow ?? n.perCoverFlagged} window average`
          : '';
        const unpaid = cookedNotPaid.length
          ? `; unpaid cooked bills: ${cookedNotPaid.map((b) => b.bill).join(', ')}`
          : '';
        return {
          findingId: step.id,
          sentence: `${n.flaggedBills} flagged bills (${n.cashSharePct}% cash)${perCover}${unpaid}.`,
        };
      }
      case 'discounts': {
        const byActor = Array.isArray(n.byActor)
          ? (n.byActor as { name: string; count: number; amount: string }[])
          : [];
        return {
          findingId: step.id,
          sentence:
            Number(n.events ?? 0) === 0
              ? `No discount events were recorded on orders using ${name}.`
              : `${n.events} discount events occurred on orders using ${name} (${byActor.map((a) => `${a.name}: ${a.count} totaling ₹${a.amount}`).join(', ')}).`,
        };
      }
      case 'resolutions': {
        const outcomes = (n.usageByOutcome ?? {}) as Record<string, string>;
        return {
          findingId: step.id,
          sentence: `Post-cooking void outcomes: ${fmt(outcomes.unresolved)} unresolved, ${fmt(outcomes.servedElsewhere)} served elsewhere, ${fmt(outcomes.loggedAsWaste)} logged as waste, ${fmt(outcomes.returned)} returned to stock.`,
        };
      }
      case 'residualSpread':
        return {
          findingId: step.id,
          sentence: `Remaining unexplained variance after suspicious voids is ${fmt(n.residual)} (${n.residualPct}% of the gap) across ${n.shifts} shifts.`,
        };
      case 'ruledOut':
        return {
          findingId: step.id,
          sentence: `Supplier status: ${String(n.supplier).toLowerCase().replace(/_/g, ' ')}; waste logged: ${fmt(n.wasteLogged)}; recount status: ${String(n.countError).toLowerCase().replace(/_/g, ' ')}.`,
        };
      default:
        return {
          findingId: step.id,
          sentence: `Recorded finding ${step.type} for your review.`,
        };
    }
  });

  const innocentExplanations: string[] = [];
  if (f11) {
    innocentExplanations.push(
      `Portioning drift or prep trim yield may explain the remaining ${fmt(f11.numbers.residual)} (${f11.numbers.residualPct}% of the gap).`,
    );
  }
  if (f12?.numbers.countError === 'NOT_YET_CHECKED' && f1?.records.length === 2) {
    innocentExplanations.push(
      `A counting or unit entry error on ${f1.records[0]!.label} or ${f1.records[1]!.label} has not yet been ruled out by a recount.`,
    );
  }
  if (Number(f4?.numbers.count ?? 0) > 0) {
    innocentExplanations.push(
      'Voids after cooking may reflect genuine guest changes or busy kitchen delays, for your review.',
    );
  }
  if (innocentExplanations.length === 0) {
    innocentExplanations.push(
      'Routine portioning variation or unrecorded kitchen waste could contribute to the variance, for your review.',
    );
  }

  return { headline, steps, innocentExplanations };
}

function recipes(prompt: string): Record<string, unknown> {
  const dishes = [...prompt.matchAll(/- ref (\S+): ([^(\n]+)/g)].map((match) => ({
    ref: match[1]!,
    name: match[2]!.trim(),
  }));
  return {
    recipes: dishes.map(({ ref, name }) => {
      if (/bottled|water|soft drink|cola/i.test(name)) {
        return {
          ref,
          noRecipeNeeded: true,
          lines: [],
          note: 'Bought in and resold as-is.',
          confidence: 96,
        };
      }
      const hint = RECIPE_HINTS.find(([pattern]) => pattern.test(name))?.[1] ?? [
        ['Onion', '50', 'G'],
        ['Tomato', '50', 'G'],
        ['Cooking oil', '15', 'ML'],
        ['Garam masala', '3', 'G'],
      ];
      return {
        ref,
        noRecipeNeeded: false,
        lines: hint.map(([ingredient, quantity, unit], index) => ({
          ingredient,
          quantity,
          unit,
          confidence: index === hint.length - 1 ? 70 : 88,
        })),
        note: 'Standard restaurant portion.',
        confidence: 84,
      };
    }),
  };
}

/**
 * An extra-detail re-read, as a real model behaves: rows it doubted come back more confident (at
 * least 80) and most price misreads are resolved; one is kept, so the demo review still shows a
 * flagged price. Other notes (veg marker, category) stay. An unreadable page stays unreadable.
 */
function readCloser(body: Record<string, unknown>): Record<string, unknown> {
  let keptPriceDoubt = false;
  const sharpen = (rows: unknown): unknown =>
    Array.isArray(rows)
      ? rows.map((row: Record<string, unknown>) => {
          const issues = Array.isArray(row.issues) ? (row.issues as string[]) : [];
          const priceDoubt = issues.some((issue) => /price/i.test(issue));
          const keep = priceDoubt && !keptPriceDoubt;
          if (keep) keptPriceDoubt = true;
          return {
            ...row,
            confidence: keep ? row.confidence : Math.max(Number(row.confidence ?? 0), 80),
            ...(priceDoubt && !keep && { issues: issues.filter((issue) => !/price/i.test(issue)) }),
          };
        })
      : rows;
  return { ...body, rows: sharpen(body.rows), lines: sharpen(body.lines) };
}

export class FakeProvider implements AiProvider {
  readonly name = 'fake';

  /** `flaky`: streams started per task; every other one is dropped. */
  private readonly streams = new Map<string, number>();

  constructor(
    private readonly scenario: FakeScenario = 'ok',
    private readonly chunkDelayMs = 110,
  ) {}

  isAvailable(): boolean {
    return true;
  }

  async *stream(request: AiRequest): AsyncIterable<AiStreamChunk> {
    if (this.scenario === 'unavailable')
      throw new AiUnavailableError('Fake provider is set to unavailable');
    const body =
      request.task === 'menu-page'
        ? menuPage(request.prompt, this.scenario)
        : request.task === 'invoice-page'
          ? invoicePage(request.prompt, this.scenario)
          : request.task === 'loss-narrative'
            ? lossNarrative(request.prompt)
            : recipes(request.prompt);
    const text = JSON.stringify(request.imageDetail === 'ultra' ? readCloser(body) : body);
    // Roughly one row per ~400 ms, like a real streamed read.
    const chunkSize = 90;
    // `flaky` drops every other stream of a task halfway, like Gemini closing it mid-event, so
    // each drop is followed by one clean read (the resume).
    const started = (this.streams.get(request.task) ?? 0) + 1;
    this.streams.set(request.task, started);
    const dropAt =
      this.scenario === 'flaky' && started % 2 === 1 ? Math.floor(text.length / 2) : Infinity;
    for (let index = 0; index < text.length; index += chunkSize) {
      if (index >= dropAt) {
        throw new AiStreamInterruptedError('Fake provider dropped the stream');
      }
      await sleep(this.chunkDelayMs, request.signal);
      yield { text: text.slice(index, index + chunkSize) };
    }
    const usage: AiUsage = { inputTokens: 1200, outputTokens: Math.ceil(text.length / 4) };
    yield { usage };
  }

  async generate(request: AiRequest): Promise<{ text: string; usage: AiUsage }> {
    try {
      return await collectStream(this.stream(request));
    } catch (error) {
      // Same contract as Gemini: an interrupted whole-response request is simply asked again.
      if (!(error instanceof AiStreamInterruptedError)) throw error;
      return collectStream(this.stream(request));
    }
  }
}
