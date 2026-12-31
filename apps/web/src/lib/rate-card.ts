import {
  type InventoryOptions,
  type InventoryPackageSize,
  inventorySupplyMeasures,
  type InventorySupplyUnit,
  isInventoryPackageUnit,
  matchName,
  parsePackSize,
  SUPPLIER_PRICES_MAX,
} from '@rms/api-contract';

/*
 * Supplier rate cards (.xlsx or .csv) are read in the browser; only the confirmed prices are sent.
 */

export const RATE_CARD_MAX_BYTES = 1024 * 1024;
export const RATE_CARD_TEMPLATE =
  'item,unit,price,pack_size\nPaneer,kg,380,\nRice,bag,2750,25 kg\n';

export type RateCardCells = readonly (readonly unknown[])[];
export type RateCardRow = {
  /** Row number in the file, counting the header as 1. */
  line: number;
  name: string;
  unit: InventorySupplyUnit | null;
  packageSize: InventoryPackageSize | null;
  unitCost: string | null;
  /** Why this row can only be skipped; null when it can be saved. */
  problem: string | null;
};
export type RateCardMatch = {
  /** The preselected ingredient, or '' to skip the row. */
  stockItemId: string;
  /** Close names, best first. */
  suggestions: string[];
};
type Item = InventoryOptions['items'][number];

const UNITS: Record<string, InventorySupplyUnit> = Object.fromEntries(
  (
    [
      ['KG', 'kg kgs kilo kilos kilogram kilograms'],
      ['G', 'g gm gms gram grams'],
      ['L', 'l ltr ltrs lt litre litres liter liters'],
      ['ML', 'ml mls millilitre millilitres milliliter milliliters'],
      ['UNIT', 'unit units pc pcs piece pieces no nos each'],
      ['PACK', 'pack packs packet packets pkt pkts'],
      ['BOX', 'box boxes'],
      ['BAG', 'bag bags'],
    ] as const
  ).flatMap(([unit, names]) => names.split(' ').map((name) => [name, unit])),
);

const text = (cell: unknown): string =>
  cell === null || cell === undefined ? '' : String(cell).trim();

function parseUnit(cell: unknown): InventorySupplyUnit | null {
  const name = text(cell)
    .toLowerCase()
    .replace(/^(?:per|1)\s+/, '')
    .replace(/\.$/, '');
  return UNITS[name] ?? null;
}

function parsePrice(cell: unknown): string | null {
  const raw =
    typeof cell === 'number'
      ? cell.toFixed(8).replace(/\.?0+$/, '')
      : text(cell)
          .replace(/^(?:₹|rs\.?|inr)\s*/i, '')
          .replace(/\s*\/-$/, '')
          .replace(/[,\s]/g, '');
  return /^\d{1,10}(?:\.\d{1,8})?$/.test(raw) && Number(raw) > 0 ? raw : null;
}

/** Only a plain size such as "25 kg"; "12 x 1 litre" would otherwise be read as 1 litre. */
function parseContents(cell: unknown): InventoryPackageSize | null {
  const raw = text(cell);
  if (!/^\d+(?:\.\d{1,3})?\s*[a-z]+\.?$/i.test(raw)) return null;
  const pack = parsePackSize(raw);
  return pack && pack.size < 1e9 ? { quantity: String(pack.size), unit: pack.unit } : null;
}

export async function readRateCardFile(file: File): Promise<RateCardCells> {
  if (file.size > RATE_CARD_MAX_BYTES) throw new Error('Choose a file up to 1 MB');
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx')) {
    const { readSheet } = await import('read-excel-file/browser');
    try {
      return await readSheet(file, { worker: false });
    } catch (cause) {
      throw new Error("This Excel file can't be read. Save it again as .xlsx or .csv", { cause });
    }
  }
  if (name.endsWith('.csv')) {
    const { default: Papa } = await import('papaparse');
    return Papa.parse<string[]>(await file.text()).data;
  }
  throw new Error('Choose an .xlsx or .csv file');
}

/** Reads the rows under the header. Throws when the file as a whole can't be used. */
export function parseRateCard(cells: RateCardCells): RateCardRow[] {
  const filled = cells.flatMap((row, index) =>
    row.some((cell) => text(cell)) ? [{ row, line: index + 1 }] : [],
  );
  const header = filled[0]?.row.map((cell) =>
    text(cell)
      .replace(/^\uFEFF/, '')
      .toLowerCase()
      .replace(/[\s_-]+/g, '_'),
  );
  if (!header) throw new Error('This file is empty');
  const column = (name: string): number => header.indexOf(name);
  const missing = ['item', 'unit', 'price'].filter((name) => column(name) < 0);
  if (missing.length) {
    throw new Error(
      `The first row needs the columns item, unit and price. Missing: ${missing.join(', ')}`,
    );
  }
  const rows = filled.slice(1);
  if (rows.length === 0) throw new Error('This file has no prices');
  if (rows.length > SUPPLIER_PRICES_MAX) {
    throw new Error(
      `A rate card can have up to ${SUPPLIER_PRICES_MAX} rows; this one has ${rows.length}`,
    );
  }
  return rows.map(({ row, line }) => {
    const name = text(row[column('item')]);
    const unit = parseUnit(row[column('unit')]);
    const unitCost = parsePrice(row[column('price')]);
    const packaged = isInventoryPackageUnit(unit);
    const packageSize = packaged ? parseContents(row[column('pack_size')]) : null;
    let problem: string | null = null;
    if (!name) problem = 'No item name';
    else if (!unit) problem = `Unknown unit “${text(row[column('unit')])}”`;
    else if (!unitCost) problem = `Price “${text(row[column('price')])}” is not valid`;
    else if (packaged && !packageSize) {
      problem = 'Needs a pack_size such as 25 kg';
    }
    return { line, name, unit, packageSize, unitCost, problem };
  });
}

/** Preselects exact names only: "Malai Paneer" must not set the price of "Paneer" by itself. */
export function matchRateCard(
  rows: readonly RateCardRow[],
  items: readonly Item[],
): RateCardMatch[] {
  const candidates = items.map(({ id, name }) => ({ key: id, name }));
  return rows.map((row) => {
    if (row.problem) return { stockItemId: '', suggestions: [] };
    const matches = matchName(row.name, candidates, { limit: candidates.length, minScore: 50 });
    const exact = matches.filter(({ score }) => score === 100);
    return {
      stockItemId: exact.length === 1 && exact[0] ? exact[0].key : '',
      suggestions: matches.map(({ key }) => key),
    };
  });
}

/** Whether a row's price can be used for an ingredient stocked in this base unit. */
export function rateCardUnitFits(row: RateCardRow, baseUnit: Item['baseUnit']): boolean {
  const measured = isInventoryPackageUnit(row.unit) ? row.packageSize?.unit : row.unit;
  return Boolean(measured) && inventorySupplyMeasures[measured!].baseUnit === baseUnit;
}
