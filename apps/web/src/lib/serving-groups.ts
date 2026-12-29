/** The groups a captain can serve a table's dishes in (REST-182). */
export const SERVING_GROUPS = [1, 2, 3] as const;

const ORDINALS: Record<number, string> = { 1: '1st', 2: '2nd', 3: '3rd' };

/** "1st", "2nd" or "3rd". */
export function servingGroupName(group: number): string {
  return ORDINALS[group] ?? String(group);
}

/** The groups in use, in serving order. */
export function usedServingGroups(items: readonly { servingGroup: number }[]): number[] {
  return [...new Set(items.map(({ servingGroup }) => servingGroup))].sort((a, b) => a - b);
}
