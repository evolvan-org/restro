'use client';

import {
  WASTE_STATUS_LABELS,
  type WasteDay,
  type WasteEntry,
  type WasteEntryStatus,
  type WasteLine,
} from '@rms/api-contract';
import { formatRupees } from '@rms/shared';
import { cn } from 'cn';
import { ImageIcon, ImageOff } from 'lucide-react';
import type { ReactElement } from 'react';

import { useWastePhotoUrl } from '@/services/api/requests/waste';

/** Badge colours from the ticket: grey, blue, amber, green, red. */
const STATUS_CLASSES: Record<WasteEntryStatus, string> = {
  LOGGED: 'bg-neutral-100 text-neutral-700 border-neutral-200',
  IN_BUFFER: 'bg-blue-100 text-blue-800 border-blue-200',
  NEEDS_REVIEW: 'bg-amber-100 text-amber-800 border-amber-200',
  ACKNOWLEDGED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  DISPUTED: 'bg-red-100 text-red-800 border-red-200',
};

export function WasteStatusBadge({ status }: { status: WasteEntryStatus }): ReactElement {
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap',
        STATUS_CLASSES[status],
      )}
    >
      {WASTE_STATUS_LABELS[status]}
    </span>
  );
}

export const rupees = (value: string | number): string => formatRupees(value);

const trim = (value: string): string => value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

const UNIT_LABEL: Record<NonNullable<WasteEntry['unit']>, string> = {
  G: 'g',
  KG: 'kg',
  ML: 'ml',
  L: 'L',
  UNIT: 'units',
};

/** "6 kg", "2 portions", "1 Half portion". */
export function quantityLabel(
  entry: Pick<WasteEntry, 'quantity' | 'unit' | 'variantName'>,
): string {
  const quantity = trim(entry.quantity);
  if (entry.unit) return `${quantity} ${UNIT_LABEL[entry.unit]}`;
  const portions = Number(quantity) === 1 ? 'portion' : 'portions';
  return entry.variantName
    ? `${quantity} ${entry.variantName} ${portions}`
    : `${quantity} ${portions}`;
}

/** A base quantity (g / ml / unit) shown in the friendliest unit: 6000 g → "6 kg". */
export function baseQuantityLabel(quantity: string, baseUnit: WasteLine['baseUnit']): string {
  const value = Number(quantity);
  if (baseUnit === 'G' && Math.abs(value) >= 1000) return `${trim((value / 1000).toFixed(3))} kg`;
  if (baseUnit === 'ML' && Math.abs(value) >= 1000) return `${trim((value / 1000).toFixed(3))} L`;
  if (baseUnit === 'G') return `${trim(value.toFixed(1))} g`;
  if (baseUnit === 'ML') return `${trim(value.toFixed(1))} ml`;
  return `${trim(value.toFixed(3))} units`;
}

export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

export const stationLabel = (station: WasteEntry['station']): string =>
  station === 'BAR' ? 'Bar' : station === 'KITCHEN' ? 'Kitchen' : '—';

export function escalationText(entry: WasteEntry, singleEntryLimit?: string): string | null {
  if (entry.escalation === 'SINGLE_ENTRY') {
    return `Single entry ${rupees(entry.countedCost)} is over the ${
      singleEntryLimit ? rupees(singleEntryLimit) : 'single-entry'
    } limit.`;
  }
  if (entry.escalation === 'DAILY_THRESHOLD')
    return 'This entry took the day over the daily limit.';
  return null;
}

/** Thumbnail of an entry's proof photo (fetched with the user's token). */
export function WastePhoto({
  entryId,
  className,
  alt,
}: {
  entryId: string;
  className?: string;
  alt: string;
}): ReactElement {
  const url = useWastePhotoUrl(entryId);
  if (!url) {
    return (
      <div
        className={cn(
          'flex items-center justify-center rounded-md bg-gradient-to-br from-neutral-200 to-neutral-100 text-neutral-400',
          className,
        )}
        aria-hidden
      >
        <ImageIcon className="size-5" />
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- object URL of a private photo
  return <img src={url} alt={alt} className={cn('rounded-md object-cover', className)} />;
}

export function MissingPhoto({ className }: { className?: string }): ReactElement {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-2 rounded-lg bg-neutral-100 text-sm text-neutral-500',
        className,
      )}
    >
      <ImageOff className="size-6" aria-hidden />
      Photo not available
    </div>
  );
}

/** "Today · beyond buffer" meter with the limit marker (staff home and overview). */
export function WasteMeter({ day, large }: { day: WasteDay; large?: boolean }): ReactElement {
  const percent = day.percent === null ? null : Number(day.percent);
  const threshold = Number(day.thresholdPct);
  const scaleMax = Math.max(threshold * 1.5, percent ?? 0, 0.1);
  const over = percent !== null && percent > threshold;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Today · beyond buffer
          </div>
          <div className={cn('font-semibold', large ? 'text-4xl' : 'text-3xl')}>
            {percent === null ? '—' : `${percent.toFixed(1)}%`}
          </div>
          {large && (
            <div className="text-sm text-muted-foreground">of {rupees(day.foodCost)} food cost</div>
          )}
        </div>
        <div className="text-right">
          <div className={cn('text-sm font-medium', over && 'text-amber-800')}>
            {day.headroom === null
              ? 'No sales yet today'
              : over
                ? 'Over the limit'
                : `${rupees(day.headroom)} headroom`}
          </div>
          <div className="text-xs text-muted-foreground">limit {threshold.toFixed(1)}%</div>
        </div>
      </div>
      <div
        className="relative h-3 overflow-hidden rounded-full bg-neutral-100"
        role="meter"
        aria-label="Waste beyond buffer today"
        aria-valuemin={0}
        aria-valuemax={scaleMax}
        aria-valuenow={percent ?? 0}
        aria-valuetext={
          percent === null ? 'No sales yet' : `${percent.toFixed(1)}% of a ${threshold}% limit`
        }
      >
        <div
          className={cn('h-full rounded-full', over ? 'bg-amber-500' : 'bg-neutral-900')}
          style={{ width: `${Math.min(100, ((percent ?? 0) / scaleMax) * 100)}%` }}
        />
        <div
          className="absolute top-0 h-full w-0.5 bg-amber-600"
          style={{ left: `${(threshold / scaleMax) * 100}%` }}
          aria-hidden
        />
      </div>
    </div>
  );
}

/** "Stock deducted" list on results and in the detail views. */
export function DeductionList({ lines }: { lines: readonly WasteLine[] }): ReactElement {
  return (
    <ul className="divide-y rounded-lg border">
      {lines.map((line) => (
        <li key={line.stockItemId} className="flex items-center gap-3 px-3 py-2.5 text-sm">
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{line.name}</div>
            {line.batchNumbers.length > 0 && (
              <div className="truncate text-xs text-muted-foreground">
                {line.batchNumbers.join(', ')}
              </div>
            )}
            {Number(line.stockAfter) < 0 && (
              <div className="text-xs text-amber-800">Stock below zero · recount needed</div>
            )}
          </div>
          <div className="font-medium tabular-nums">
            −{baseQuantityLabel(line.quantity, line.baseUnit)}
          </div>
          <div className="w-16 text-right text-muted-foreground tabular-nums">
            {rupees(line.cost)}
          </div>
        </li>
      ))}
    </ul>
  );
}
