import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@rms/db';

import type { JobRunContext } from '../ai/jobs/ai-job-runner';
import { type AiProvider, AiUnavailableError } from '../ai/provider/ai-provider';
import type { CaseFindings } from './engine/detection';
import type { LossCasesRepository } from './loss-cases.repository';
import { LossCountSummaryHandler } from './loss-count-summary.handler';

const D = (value: string | number) => new Prisma.Decimal(value);

function sampleFindings(name: string, baseUnit: 'G' | 'ML', amount: string): CaseFindings {
  return {
    version: 1,
    ingredient: { id: name.toLowerCase(), name, baseUnit },
    window: { start: '2026-11-01T04:00:00.000Z', end: '2026-12-01T04:00:00.000Z', days: 30 },
    gap: { quantity: '3200', pct: '14.95', amount },
    steps: [
      {
        id: 'F1',
        step: 1,
        type: 'gap',
        numbers: { actual: '24600', theoretical: '21400', gap: '3200', gapPct: '14.95', amount },
        records: [],
      },
    ],
    confidence: 'HIGH',
    estimates: { monthlyFoodCost: amount, monthlyUnbilled: null },
    people: name === 'Paneer' ? [{ id: 'u-meera', name: 'Meera' }] : [],
  };
}

function setup(provider: AiProvider) {
  const cases = {
    countSummaryContext: jest.fn().mockResolvedValue({
      analysis: { id: 'a1', summaryStatus: 'PENDING', count: { number: 31 } },
      cases: [
        {
          id: 'c1',
          number: 7,
          narrativeStatus: 'READY',
          narrative: { headline: 'Paneer is short by 3.2 kg, associated with voids by Meera.' },
          findings: sampleFindings('Paneer', 'G', '1024'),
          stockItem: { name: 'Paneer' },
          variance: { lossAmount: D('1024.00') },
        },
        {
          id: 'c2',
          number: 8,
          narrativeStatus: 'READY',
          narrative: { headline: 'Cream is short by 3.2 L.' },
          findings: sampleFindings('Cream', 'ML', '300'),
          stockItem: { name: 'Cream' },
          variance: { lossAmount: D('300.00') },
        },
      ],
    }),
    saveCountSummary: jest.fn().mockResolvedValue(undefined),
    failCountSummary: jest.fn().mockResolvedValue(undefined),
  };
  const config = {
    get: jest.fn((key: string) =>
      key === 'AI_MODEL_LOSS' ? 'gemini-3.8-flash' : 'gemini-3.5-flash',
    ),
  };
  const handler = new LossCountSummaryHandler(
    cases as unknown as LossCasesRepository,
    provider,
    config as unknown as ConfigService,
  );
  const recordUsage = jest.fn().mockResolvedValue(undefined);
  const context = {
    job: {
      id: 'job-summary-1',
      restaurantId: 'r1',
      createdByUserId: 'u-owner',
      kind: 'LOSS_COUNT_SUMMARY',
      context: 'POST_ONBOARDING',
      status: 'RUNNING',
      input: { analysisId: 'a1' },
      result: null,
      pagesTotal: 1,
      pagesDone: 0,
      errorCode: null,
      attempts: 1,
      imagesPurgedAt: null,
      createdAt: new Date(),
      finishedAt: null,
    },
    signal: new AbortController().signal,
    emit: jest.fn(),
    saveResult: jest.fn(),
    recordUsage,
  } as unknown as JobRunContext;

  return { handler, cases, context, recordUsage };
}

function makeProvider(overrides: Partial<AiProvider>): AiProvider {
  return {
    name: 'mock',
    isAvailable: () => true,
    generate: jest.fn(),
    stream: jest.fn(),
    ...overrides,
  };
}

describe('LossCountSummaryHandler', () => {
  it('generates, validates and saves the combined count summary', async () => {
    const provider = makeProvider({
      generate: jest.fn().mockResolvedValue({
        text: JSON.stringify({
          summary:
            'Two critical cases total ₹1,324: Paneer is short by 3.2 kg (₹1,024) with voids linked to Meera, and Cream is short by 3.2 L (₹300).',
        }),
        usage: { inputTokens: 100, outputTokens: 40, model: 'gemini-3.8-flash' },
      }),
    });
    const { handler, cases, context, recordUsage } = setup(provider);

    const outcome = await handler.run(context);

    expect(outcome).toEqual({ status: 'SUCCEEDED', errorCode: null });
    expect(cases.saveCountSummary).toHaveBeenCalledWith(
      'a1',
      expect.stringContaining('Two critical cases total ₹1,324'),
    );
    expect(cases.failCountSummary).not.toHaveBeenCalled();
    expect(recordUsage).toHaveBeenCalledTimes(1);
  });

  it('retries up to 3 times on hallucinated output and marks summary FAILED without failing cases', async () => {
    const provider = makeProvider({
      generate: jest.fn().mockResolvedValue({
        text: JSON.stringify({
          summary: 'Paneer is short by 999 kg due to Vikram.',
        }),
        usage: { inputTokens: 50, outputTokens: 20, model: 'gemini-3.8-flash' },
      }),
    });
    const { handler, cases, context } = setup(provider);

    const outcome = await handler.run(context);

    expect(outcome).toEqual({ status: 'FAILED', errorCode: 'INVALID_OUTPUT' });
    expect(provider.generate).toHaveBeenCalledTimes(3);
    expect(cases.failCountSummary).toHaveBeenCalledWith('a1');
    expect(cases.saveCountSummary).not.toHaveBeenCalled();
  });

  it('marks summary FAILED when AI provider is unavailable', async () => {
    const provider = makeProvider({
      isAvailable: () => false,
      generate: jest.fn().mockRejectedValue(new AiUnavailableError('down')),
    });
    const { handler, cases, context } = setup(provider);

    const outcome = await handler.run(context);

    expect(outcome).toEqual({ status: 'FAILED', errorCode: 'AI_UNAVAILABLE' });
    expect(cases.failCountSummary).toHaveBeenCalledWith('a1');
  });

  it('fails if any critical case narrative is not READY', async () => {
    const provider = makeProvider({
      generate: jest.fn(),
    });
    const { handler, cases, context } = setup(provider);
    cases.countSummaryContext.mockResolvedValue({
      analysis: { id: 'a1', summaryStatus: 'PENDING', count: { number: 31 } },
      cases: [
        {
          id: 'c1',
          number: 7,
          narrativeStatus: 'FAILED',
          narrative: null,
          findings: sampleFindings('Paneer', 'G', '1024'),
          stockItem: { name: 'Paneer' },
          variance: { lossAmount: D('1024.00') },
        },
      ],
    });

    const outcome = await handler.run(context);

    expect(outcome).toEqual({ status: 'FAILED', errorCode: 'INVALID_OUTPUT' });
    expect(provider.generate).not.toHaveBeenCalled();
    expect(cases.failCountSummary).toHaveBeenCalledWith('a1');
  });
});
