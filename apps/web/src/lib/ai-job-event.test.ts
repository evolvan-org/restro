import type { AiJobDetailResponse, AiJobEvent, AiJobItem } from '@rms/api-contract';

import { mergeAiJobEvent } from './ai-job-event';

const jobId = '00000000-0000-4000-8000-000000000001';
const row = (seq: number): AiJobItem => ({ seq, page: 1, confidence: 100, data: {} });
const running: AiJobDetailResponse = {
  job: {
    id: jobId,
    kind: 'INVOICE_SCAN',
    status: 'RUNNING',
    context: 'POST_ONBOARDING',
    pagesTotal: 1,
    pagesDone: 0,
    itemCount: 1,
    errorCode: null,
    pages: [],
    invoiceHeader: null,
    droppedRows: 0,
    imagesAvailable: true,
    createdAt: '2026-12-30T06:32:01.494Z',
    finishedAt: null,
  },
  items: [row(1)],
};
const event = (overrides: Partial<AiJobEvent>): AiJobEvent => ({
  jobId,
  status: 'RUNNING',
  pagesDone: 0,
  pagesTotal: 1,
  item: null,
  ...overrides,
});

describe('mergeAiJobEvent', () => {
  it('keeps a finished job running until the full fetch brings the invoice header', () => {
    const merged = mergeAiJobEvent(running, event({ status: 'SUCCEEDED', pagesDone: 1 }));
    expect(merged.job).toMatchObject({ status: 'RUNNING', pagesDone: 1, invoiceHeader: null });
  });

  it('adds new rows in order and ignores repeated ones', () => {
    const added = mergeAiJobEvent(running, event({ item: row(0) }));
    expect(added.items.map(({ seq }) => seq)).toEqual([0, 1]);
    expect(added.job.itemCount).toBe(2);
    expect(mergeAiJobEvent(added, event({ item: row(1) })).items).toHaveLength(2);
  });
});
