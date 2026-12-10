import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  INVENTORY_CSV_MAX_ROWS,
  type InventoryCsvItem,
  inventoryCsvItemSchema,
  type InventoryItem,
  type OnboardingInventoryRow,
  type OpeningInventoryStock,
  openingStockSchema,
} from '@rms/api-contract';
import { Prisma } from '@rms/db';

type CsvRecord = { line: number; values: string[] };

const MAX_CELL_LENGTH = 1000;

export function encodeInventoryCsv(rows: readonly (readonly string[])[]): string {
  const contents = rows
    .map((row) =>
      row
        .map((cell) => (/[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell))
        .join(','),
    )
    .join('\r\n');
  return `\uFEFF${contents}\r\n`;
}

/** Quote the cell as text in spreadsheets even when it begins with a formula operator. */
export function escapeInventoryCsvText(value: string): string {
  return /^(?:'|[\t\r\n]|0\d)|^\s*[=+\-@＝＋－＠]/u.test(value) ? `'${value}` : value;
}

export function unescapeInventoryCsvText(value: string): string {
  if (!value.startsWith("'")) return value;
  const text = value.slice(1);
  return escapeInventoryCsvText(text) === value ? text : value;
}

/**
 * Strict RFC 4180-style reader shared by every CSV upload. `maxRecords` includes the header row;
 * `rowNoun` names the data rows in the limit message.
 */
export function readInventoryCsv(
  buffer: Buffer,
  maxRecords: number,
  rowNoun = 'ingredient',
): CsvRecord[] {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new BadRequestException('Upload a UTF-8 encoded CSV file');
  }
  if (text.includes('\0')) throw new BadRequestException('CSV contains a null character');

  const records: CsvRecord[] = [];
  let line = 1;
  let recordLine = 1;
  let values: string[] = [];
  let field = '';
  let state: 'unquoted' | 'quoted' | 'closed' = 'unquoted';

  function finishField(): void {
    // Far above any real column limit; keeps one runaway cell from bloating a preview or draft.
    if (field.length > MAX_CELL_LENGTH) {
      throw new BadRequestException(`CSV line ${recordLine}: A value is too long`);
    }
    values.push(field);
    field = '';
    state = 'unquoted';
  }

  function finishRecord(): void {
    finishField();
    if (values.some((value) => value !== '')) {
      if (records.length >= maxRecords) {
        throw new BadRequestException(`CSV can include up to ${maxRecords - 1} ${rowNoun} rows`);
      }
      records.push({ line: recordLine, values });
    }
    values = [];
    recordLine = line + 1;
  }

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (state === 'quoted') {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          state = 'closed';
        }
      } else {
        field += char;
        if (char === '\n' || (char === '\r' && text[index + 1] !== '\n')) line += 1;
      }
      continue;
    }

    if (char === ',') {
      finishField();
    } else if (char === '\n' || char === '\r') {
      finishRecord();
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      line += 1;
    } else if (char === '"' && state === 'unquoted' && field === '') {
      state = 'quoted';
    } else if (char === '"' || state === 'closed') {
      throw new BadRequestException(`CSV line ${line}: Invalid quoted field`);
    } else {
      field += char;
    }
  }

  if (state === 'quoted')
    throw new BadRequestException(`CSV line ${recordLine}: Quoted field is not closed`);
  finishRecord();
  return records;
}

/** The stock cells of one row, as typed. `exportedOnHand` is the balance the export was made at. */
export type CsvStockCells = { onHand: string; exportedOnHand: string; reason: string };

type IngredientRow = {
  line: number;
  item: InventoryCsvItem;
  stock: CsvStockCells;
  opening?: OpeningInventoryStock;
};

const openingColumns: Record<keyof OpeningInventoryStock, string> = {
  quantity: 'opening_quantity',
  unitCost: 'opening_unit_cost',
  reason: 'opening_reason',
};

const headers = [
  'ingredient_id',
  'name',
  'sku',
  'base_unit',
  'reorder_level',
  'on_hand',
  'average_unit_cost',
  'status',
  ...Object.values(openingColumns),
  'adjust_reason',
  'exported_on_hand',
] as const;
const requiredHeaders = ['name', 'base_unit', 'reorder_level'];
const allowedHeaders = new Set<string>(headers);
const csvFields: Record<keyof InventoryCsvItem, string> = {
  id: 'ingredient_id',
  name: 'name',
  sku: 'sku',
  baseUnit: 'base_unit',
  reorderLevel: 'reorder_level',
};

export function inventoryCsvString(items: readonly InventoryItem[]): string {
  return encodeInventoryCsv([
    headers,
    ...items.map((item) => [
      item.id,
      escapeInventoryCsvText(item.name),
      escapeInventoryCsvText(item.sku ?? ''),
      item.baseUnit ?? '',
      item.reorderLevel,
      item.openedAt ? item.currentStock : '',
      item.averageUnitCost ?? '',
      item.isActive ? 'ACTIVE' : 'ARCHIVED',
      ...Object.values(openingColumns).map(() => ''),
      '',
      item.openedAt ? item.currentStock : '',
    ]),
  ]);
}

const DEFAULT_ADJUST_REASON = 'CSV import';

function csvQuantity(value: string): Prisma.Decimal | null {
  return /^-?\d{1,9}(?:\.\d{1,3})?$/.test(value) ? new Prisma.Decimal(value) : null;
}

/**
 * The adjustment an edited `on_hand` asks for, or null when the row leaves stock alone. An edit is
 * applied only if the balance has not moved since the export, so an old file can never undo sales
 * or receipts recorded after it was downloaded.
 */
export function inventoryCsvStockChange(
  { openedAt, currentStock }: { openedAt: Date | null; currentStock: Prisma.Decimal },
  { onHand, exportedOnHand, reason }: CsvStockCells,
): { quantity: Prisma.Decimal; reason: string } | null {
  if (!onHand) {
    if (!exportedOnHand) return null;
    throw new BadRequestException('on_hand was cleared; enter 0 to remove all stock');
  }
  const target = csvQuantity(onHand);
  if (!target) throw new BadRequestException('on_hand: Enter up to 3 decimal places');
  if (!openedAt) {
    throw new BadRequestException(
      'on_hand cannot be set before the first count; clear it and fill opening_quantity, opening_unit_cost, and opening_reason',
    );
  }
  const exported = csvQuantity(exportedOnHand);
  if (target.eq(currentStock) || exported?.eq(target)) return null;
  if (!exported?.eq(currentStock)) {
    throw new ConflictException(
      `Stock is now ${currentStock.toFixed()}, which is not what this file was exported with. Export again and redo the on_hand edit`,
    );
  }
  if (target.isNegative()) throw new BadRequestException('on_hand cannot be negative');
  if (reason.length > 500)
    throw new BadRequestException('adjust_reason: Use at most 500 characters');
  return { quantity: target.minus(currentStock), reason: reason || DEFAULT_ADJUST_REASON };
}

/** Reads the file and checks its header; problems with the file as a whole are thrown. */
function inventoryCsvRecords(file: Buffer): { columns: string[]; rows: CsvRecord[] } {
  const [header, ...rows] = readInventoryCsv(file, INVENTORY_CSV_MAX_ROWS + 1);
  if (!header || !rows.length)
    throw new BadRequestException('CSV must contain a header and at least one ingredient row');
  const columns = header.values.map((value) => value.trim().toLowerCase());
  if (new Set(columns).size !== columns.length)
    throw new BadRequestException('CSV contains duplicate column names');
  const missing = requiredHeaders.filter((name) => !columns.includes(name));
  if (missing.length) throw new BadRequestException(`Missing CSV columns: ${missing.join(', ')}`);
  const unknown = columns.filter((name) => !allowedHeaders.has(name));
  if (unknown.length)
    throw new BadRequestException(`Unrecognized CSV columns: ${unknown.join(', ')}`);
  return { columns, rows };
}

/**
 * The same file format as Inventory › Import, read as editable onboarding rows: row problems are
 * left for the caller to report rather than thrown. Columns onboarding has no use for (ids,
 * balances, opening reason) are accepted and ignored, so an export can be uploaded as-is.
 */
export function inventoryCsvDraftRows(file: Buffer, key: () => string): OnboardingInventoryRow[] {
  const { columns, rows } = inventoryCsvRecords(file);
  return rows.map(({ values, line }) => {
    const get = (name: string): string => values[columns.indexOf(name)] ?? '';
    return {
      key: key(),
      line,
      name: unescapeInventoryCsvText(get('name')).trim(),
      sku: unescapeInventoryCsvText(get('sku')).trim(),
      baseUnit: get('base_unit').trim().toUpperCase(),
      reorderLevel: get('reorder_level').trim(),
      openingQuantity: get(openingColumns.quantity).trim(),
      openingUnitCost: get(openingColumns.unitCost).trim(),
    };
  });
}

export function inventoryCsvItems(file: Buffer): IngredientRow[] {
  const { columns, rows } = inventoryCsvRecords(file);

  const foundIds = new Set<string>();
  return rows.map(({ values, line }) => {
    if (values.length !== columns.length) {
      throw new BadRequestException(`CSV line ${line}: Expected ${columns.length} columns`);
    }
    const get = (name: string) => values[columns.indexOf(name)];
    const name = get('name') ?? '';
    const sku = get('sku');
    const parsed = inventoryCsvItemSchema.safeParse({
      id: get('ingredient_id')?.trim().toLowerCase() || undefined,
      name: unescapeInventoryCsvText(name),
      sku: sku === undefined ? undefined : unescapeInventoryCsvText(sku),
      baseUnit: get('base_unit')?.trim().toUpperCase() || undefined,
      reorderLevel: get('reorder_level')?.trim(),
    });
    if (!parsed.success) {
      const details = parsed.error.issues.map(
        ({ path, message }) => `${csvFields[path[0] as keyof InventoryCsvItem]}: ${message}`,
      );
      throw new BadRequestException(`CSV line ${line}: ${details.join('; ')}`);
    }
    const { id } = parsed.data;
    if (id && foundIds.has(id))
      throw new BadRequestException(`CSV line ${line}: Ingredient ID appears more than once`);
    if (id) foundIds.add(id);
    const stock = {
      onHand: get('on_hand')?.trim() ?? '',
      exportedOnHand: get('exported_on_hand')?.trim() ?? '',
      reason: get('adjust_reason')?.trim() ?? '',
    };
    const opening = {
      quantity: get(openingColumns.quantity)?.trim() ?? '',
      unitCost: get(openingColumns.unitCost)?.trim() ?? '',
      reason: get(openingColumns.reason)?.trim() ?? '',
    };
    if (!Object.values(opening).some(Boolean)) return { line, item: parsed.data, stock };

    const parsedOpening = openingStockSchema.safeParse(opening);
    if (!parsedOpening.success) {
      const details = parsedOpening.error.issues.map(
        ({ path, message }) =>
          `${openingColumns[path[0] as keyof OpeningInventoryStock]}: ${message}`,
      );
      throw new BadRequestException(`CSV line ${line}: ${details.join('; ')}`);
    }
    return { line, item: parsed.data, stock, opening: parsedOpening.data };
  });
}
