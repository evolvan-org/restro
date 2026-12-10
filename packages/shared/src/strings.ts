/** Small string helpers with no external dependencies. */

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function isBlank(value: string | null | undefined): boolean {
  return value == null || value.trim().length === 0;
}

/** Display label for a table, joined with any tables merged into it, e.g. "T1 + T2". */
export function formatTableLabel(tableNumber: string, mergedTableNumbers: string[] = []): string {
  return [tableNumber, ...mergedTableNumbers].join(' + ');
}
