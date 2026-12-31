'use client';

import type { InventoryOptions, SupplierSetPriceInput, SupplyPrice } from '@rms/api-contract';
import { Download } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/ui/button';
import { downloadBlob } from '@/lib/download-blob';
import {
  matchRateCard,
  parseRateCard,
  RATE_CARD_TEMPLATE,
  type RateCardRow,
  rateCardUnitFits,
  readRateCardFile,
} from '@/lib/rate-card';

import { InventoryDialog, InventoryInput, InventorySelect, InventorySubmit } from './form-controls';
import { formatSupplyPrice } from './inventory-view';

type Item = InventoryOptions['items'][number];
type ReviewRow = RateCardRow & { stockItemId: string; suggestions: string[] };

function rowPrice(row: RateCardRow): SupplyPrice | null {
  return row.unit && row.unitCost
    ? { unitCost: row.unitCost, unit: row.unit, packageSize: row.packageSize }
    : null;
}

/** Reads a supplier's rate card and reviews it row by row. Saving is up to `onConfirm`. */
export function RateCardForm({
  items,
  setPrices,
  pending = false,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  items: readonly Item[];
  /** Today's set price per ingredient, shown beside the new one. */
  setPrices: ReadonlyMap<string, SupplyPrice>;
  pending?: boolean;
  confirmLabel: (count: number) => string;
  onConfirm: (prices: SupplierSetPriceInput[]) => void;
  onClose: () => void;
}): ReactElement {
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<ReviewRow[] | null>(null);
  const [error, setError] = useState<string>();
  const [reading, setReading] = useState(false);

  async function read(file: File | undefined): Promise<void> {
    setError(undefined);
    if (!file) return;
    setReading(true);
    try {
      const parsed = parseRateCard(await readRateCardFile(file));
      const matches = matchRateCard(parsed, items);
      setRows(
        parsed.map((row, index) => ({
          ...row,
          stockItemId: matches[index]?.stockItemId ?? '',
          suggestions: matches[index]?.suggestions ?? [],
        })),
      );
      setFileName(file.name);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "This file can't be read");
    } finally {
      setReading(false);
    }
  }

  if (!rows) {
    return (
      <InventoryDialog title="Upload rate card" onClose={onClose}>
        <p className="text-sm text-muted-foreground">
          An .xlsx or .csv file with the columns <code>item</code>, <code>unit</code>,{' '}
          <code>price</code> and, for packs, boxes and bags, <code>pack_size</code> such as 25 kg.
          Up to 200 rows. Prices are before GST. You review every row before anything is saved.
        </p>
        <InventoryInput
          label="Rate card file"
          type="file"
          accept=".xlsx,.csv,text/csv"
          disabled={reading}
          error={error}
          onChange={(event) => void read(event.target.files?.[0])}
        />
        {reading && (
          <p role="status" className="text-sm text-muted-foreground">
            Reading the file…
          </p>
        )}
        <Button
          type="button"
          variant="link"
          className="self-start px-0"
          onClick={() =>
            downloadBlob(new Blob([RATE_CARD_TEMPLATE], { type: 'text/csv' }), 'rate-card.csv')
          }
        >
          <Download aria-hidden /> Download a CSV template
        </Button>
      </InventoryDialog>
    );
  }

  const byId = new Map(items.map((item) => [item.id, item]));
  const uses = new Map<string, number>();
  for (const { stockItemId } of rows) {
    if (stockItemId) uses.set(stockItemId, (uses.get(stockItemId) ?? 0) + 1);
  }
  const rowError = (row: ReviewRow): string | undefined => {
    const item = byId.get(row.stockItemId);
    if (!item) return undefined;
    if ((uses.get(item.id) ?? 0) > 1) return `${item.name} is chosen on another row too`;
    if (!rateCardUnitFits(row, item.baseUnit)) return `${item.name} is not measured in this unit`;
    return undefined;
  };
  const chosen = rows.filter(({ stockItemId }) => stockItemId);
  const invalid = chosen.some((row) => rowError(row));
  const unmatched = rows.filter(({ stockItemId, problem }) => !stockItemId && !problem).length;
  const choicesFor = (row: ReviewRow) => {
    const suggested = new Set(row.suggestions);
    return [
      { value: '', label: 'Skip this row' },
      ...row.suggestions.flatMap((id) => {
        const item = byId.get(id);
        return item ? [{ value: id, label: item.name }] : [];
      }),
      ...items
        .filter(({ id }) => !suggested.has(id))
        .map(({ id, name }) => ({ value: id, label: name })),
    ];
  };

  return (
    <InventoryDialog
      wide
      title="Review rate card"
      description={`${fileName} · ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}. Nothing is saved until you confirm.`}
      onClose={onClose}
      isPending={pending}
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (invalid || !chosen.length) return;
          onConfirm(
            chosen.flatMap(({ stockItemId, unit, unitCost, packageSize }) =>
              unit && unitCost
                ? [{ stockItemId, unit, unitCost, packageSize: packageSize ?? undefined }]
                : [],
            ),
          );
        }}
      >
        {unmatched > 0 && (
          <p role="status" className="rounded-lg bg-amber-100 px-3.5 py-2.5 text-sm text-amber-900">
            <strong>
              {unmatched} {unmatched === 1 ? "row doesn't" : "rows don't"} match an ingredient.
            </strong>{' '}
            Pick one, or leave {unmatched === 1 ? 'it' : 'them'} skipped.
          </p>
        )}
        <ul className="divide-y rounded-lg border" aria-label="Rate card rows">
          {rows.map((row, index) => {
            const price = rowPrice(row);
            const current = setPrices.get(row.stockItemId);
            return (
              <li
                key={row.line}
                className="grid grid-cols-2 items-center gap-x-4 gap-y-2 p-3.5 lg:grid-cols-[1.2fr_1.4fr_1fr_1fr]"
              >
                <div className="min-w-0 max-lg:col-span-2">
                  <p className="font-semibold break-words">{row.name || `Row ${row.line}`}</p>
                  {row.problem && <p className="text-sm text-red-800">{row.problem}</p>}
                </div>
                <div className="min-w-0 max-lg:col-span-2">
                  {row.problem ? (
                    <p className="text-sm text-muted-foreground">This row will be skipped</p>
                  ) : (
                    <InventorySelect
                      label="Your ingredient"
                      options={choicesFor(row)}
                      value={row.stockItemId}
                      disabled={pending}
                      error={rowError(row)}
                      onChange={(event) => {
                        const stockItemId = event.target.value;
                        setRows((before) =>
                          (before ?? []).map((entry, at) =>
                            at === index ? { ...entry, stockItemId } : entry,
                          ),
                        );
                      }}
                    />
                  )}
                </div>
                <div className="text-sm tabular-nums">
                  <p className="text-xs text-muted-foreground">Set price now</p>
                  <p>{current ? formatSupplyPrice(current) : '—'}</p>
                </div>
                <div className="text-sm tabular-nums">
                  <p className="text-xs text-muted-foreground">New price</p>
                  <p className="font-semibold">{price ? formatSupplyPrice(price) : '—'}</p>
                </div>
              </li>
            );
          })}
        </ul>
        <InventorySubmit
          pending={pending}
          disabled={invalid || chosen.length === 0}
          label={confirmLabel(chosen.length)}
          onClose={onClose}
        />
      </form>
    </InventoryDialog>
  );
}
