import {
  ACTIVE_AI_JOB_STATUSES,
  type AiJobDetailResponse,
  type AiJobEvent,
} from '@rms/api-contract';

const ACTIVE = new Set<string>(ACTIVE_AI_JOB_STATUSES);

/**
 * Adds a live event to the cached job. Events carry rows and progress, but not page statuses or the
 * invoice header, so a finished job keeps its running status until the full fetch replaces it.
 * Otherwise a screen that reads the result once would read it without the header.
 */
export function mergeAiJobEvent(
  current: AiJobDetailResponse,
  { item, status, pagesDone, pagesTotal }: AiJobEvent,
): AiJobDetailResponse {
  const items =
    item && !current.items.some((existing) => existing.seq === item.seq)
      ? [...current.items, item].sort((a, b) => a.seq - b.seq)
      : current.items;
  return {
    job: {
      ...current.job,
      status: ACTIVE.has(status) ? status : current.job.status,
      pagesDone,
      pagesTotal,
      itemCount: items.length,
    },
    items,
  };
}
