'use client';

import { DATE_RANGE_PRESETS, type DateRangePreset } from '@rms/shared';
import { type FormEvent, type ReactElement, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ContextualHelp } from '@/components/ui/contextual-help';
import { Input } from '@/components/ui/input';

import styles from './list.module.css';
import { BILLING_PRESET_LABELS, type BillingRange } from './useBillingRange';

type BillingRangeBarProps = {
  range: BillingRange;
  onChange: (range: BillingRange) => void;
  /** Server-resolved range, shown as a label ("1 Nov – 30 Nov 2026"). */
  resolved?: { from: string; to: string };
  compact?: boolean;
  hideRangeLabel?: boolean;
  labels?: Partial<Record<DateRangePreset, string>>;
  groupLabel?: string;
};

export function formatRangeLabel({ from, to }: { from: string; to: string }): string {
  // Dates are calendar days already resolved in the restaurant timezone; format them as UTC so the
  // viewer's own timezone can't shift them by a day.
  const format = new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return format.formatRange(new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`));
}

export default function BillingRangeBar({
  range,
  onChange,
  resolved,
  compact = false,
  hideRangeLabel = false,
  labels,
  groupLabel = 'Date range',
}: BillingRangeBarProps): ReactElement {
  const id = useId();
  const [customOpen, setCustomOpen] = useState(range.preset === 'custom');
  const [from, setFrom] = useState(range.preset === 'custom' ? range.from : (resolved?.from ?? ''));
  const [to, setTo] = useState(range.preset === 'custom' ? range.to : (resolved?.to ?? ''));
  const [error, setError] = useState<string | null>(null);

  function applyCustom(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!from || !to) return setError('Choose a start and an end date');
    if (from > to) return setError('End date must be on or after the start date');
    setError(null);
    onChange({ preset: 'custom', from, to });
  }

  return (
    <div className={styles.rangeBar} data-compact={compact || undefined}>
      <div className="flex items-center gap-1">
        <div className={styles.filters} role="group" aria-label={groupLabel}>
          {DATE_RANGE_PRESETS.map((preset) => {
            const pressed =
              preset === 'custom' ? customOpen : !customOpen && range.preset === preset;
            return (
              <button
                type="button"
                key={preset}
                className={styles.filter}
                aria-pressed={pressed}
                aria-label={labels?.[preset] ? BILLING_PRESET_LABELS[preset] : undefined}
                aria-expanded={preset === 'custom' ? customOpen : undefined}
                aria-controls={preset === 'custom' ? `${id}-custom` : undefined}
                onClick={() => {
                  if (preset === 'custom') {
                    if (!from && resolved) setFrom(resolved.from);
                    if (!to && resolved) setTo(resolved.to);
                    setCustomOpen(true);
                    return;
                  }
                  setCustomOpen(false);
                  setError(null);
                  onChange({ preset });
                }}
              >
                {labels?.[preset] ?? BILLING_PRESET_LABELS[preset]}
              </button>
            );
          })}
        </div>
        <ContextualHelp topic="Billing date range" besideLabel>
          Use a preset or enter a custom start and end date to filter the bills shown.
        </ContextualHelp>
      </div>
      {customOpen && (
        <form
          id={`${id}-custom`}
          className={styles.customRange}
          aria-label="Custom date range"
          noValidate
          onSubmit={applyCustom}
        >
          <label className={styles.dateField}>
            <span>From</span>
            <Input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(event) => setFrom(event.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? `${id}-error` : undefined}
              required
            />
          </label>
          <label className={styles.dateField}>
            <span>To</span>
            <Input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(event) => setTo(event.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? `${id}-error` : undefined}
              required
            />
          </label>
          <Button type="submit" className={styles.actionButton}>
            Apply
          </Button>
          {error && (
            <p id={`${id}-error`} role="alert" className={styles.rangeError}>
              {error}
            </p>
          )}
        </form>
      )}
      {resolved && !hideRangeLabel && (
        <p className={styles.rangeLabel} aria-live="polite">
          {formatRangeLabel(resolved)}
        </p>
      )}
    </div>
  );
}
