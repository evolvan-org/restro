/** A business date (`YYYY-MM-DD`) as a readable date, independent of the viewer's timezone. */
export function formatBusinessDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Whole paise from a money string or a half-typed amount; null when it isn't a valid amount. */
export function toPaise(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(trimmed)) return null;
  const [rupees = '0', paise = ''] = trimmed.split('.');
  return Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
}

/** Paise back to a 2-decimal amount, keeping the sign. */
export function fromPaise(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const absolute = Math.abs(paise);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

/** Counted cash as the API wants it (`123.40`), or null while it isn't a valid amount. */
export function normalizeMoney(value: string): string | null {
  const paise = toPaise(value);
  return paise === null ? null : fromPaise(paise);
}
