const DAY_MS = 24 * 60 * 60_000;

/** The closest milestone already reached. A missed earlier one is skipped, not sent late. */
export function reminderMilestone(
  endsAt: Date,
  now: Date,
  milestones: readonly number[],
): number | null {
  const daysLeft = (endsAt.getTime() - now.getTime()) / DAY_MS;
  if (daysLeft <= 0) return null;
  return [...milestones].sort((a, b) => a - b).find((days) => daysLeft <= days) ?? null;
}
