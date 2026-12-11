import type { ConfigService } from '@nestjs/config';
import { NotificationEntity, NotificationType, Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { AiJobRunner, JobRunContext } from '../ai/jobs/ai-job-runner';
import type { AiProvider } from '../ai/provider/ai-provider';
import { FakeProvider } from '../ai/provider/fake.provider';
import type { NotificationsService } from '../notifications/notifications.service';
import type { CaseEvidence } from './engine/detection';
import { LossCaseHandler } from './loss-case.handler';
import type { LossCasesRepository } from './loss-cases.repository';
import type { LossEvidenceRepository } from './loss-evidence.repository';
import type { LossFlagService } from './loss-flag.service';

const D = (value: string | number) => new Prisma.Decimal(value);
const ravi = { id: 'u-ravi', name: 'Ravi' };
const meera = { id: 'u-meera', name: 'Meera' };

function sampleEvidence(): CaseEvidence {
  return {
    ingredient: { id: 'paneer', name: 'Paneer', baseUnit: 'G', unitCost: D('0.32') },
    window: { start: new Date('2026-11-01T04:00:00Z'), end: new Date('2026-12-01T04:00:00Z') },
    timeZone: 'Asia/Kolkata',
    servicePeriods: [{ name: 'Evening', startMinute: 1080, endMinute: 0 }],
    variance: {
      id: 'var1',
      variance: D(3200),
      variancePct: D('14.95'),
      lossAmount: D(1024),
      opening: D(6000),
      received: D(26000),
      waste: D(400),
      closing: D(7000),
      actual: D(24600),
      theoretical: D(21400),
      voidedCooked: D(2280),
      voidOutcomes: { unresolved: '2280', servedElsewhere: '0', loggedAsWaste: '0', returned: '0' },
      dishBreakdown: [],
    },
    counts: {
      previous: { type: 'count', id: 'l0', label: 'CS-0030' },
      current: { type: 'count', id: 'l1', label: 'CS-0031' },
    },
    sales: [],
    voids: [
      {
        id: 'v1',
        kotId: 'k1',
        kotNumber: 'K-221',
        orderId: 'o1',
        dishName: 'Paneer tikka',
        quantity: 2,
        usage: D(2280),
        value: D(640),
        voidedAt: new Date('2026-11-03T15:00:00Z'),
        cookingStartedAt: new Date('2026-11-03T14:48:00Z'),
        reasonName: 'Guest changed mind',
        innocent: false,
        voidedBy: meera,
        captain: ravi,
        resolution: 'PENDING_RESOLUTION',
        resolvedBy: null,
        wasteEntryId: null,
        chargedToGuest: false,
      },
    ],
    receipts: [],
    wasteRecords: [],
    windowVoids: [{ voidedById: meera.id, captainId: ravi.id }],
    baselineVoids: [],
    bills: [],
    recounted: false,
  };
}

function setup(provider: AiProvider, existingCase: Record<string, unknown> | null = null) {
  const evidence = {
    caseEvidence: jest.fn().mockResolvedValue(sampleEvidence()),
  };
  const cases = {
    variance: jest.fn().mockResolvedValue({ analysisId: 'a1', stockItemId: 'paneer' }),
    caseForVariance: jest.fn().mockResolvedValue(existingCase),
    createCase: jest.fn().mockResolvedValue({ id: 'case1', number: 7, created: true }),
    saveNarrative: jest.fn().mockResolvedValue(undefined),
    failNarrative: jest.fn().mockResolvedValue(undefined),
    settleAnalysis: jest.fn().mockResolvedValue(undefined),
    failAnalysis: jest.fn().mockResolvedValue(undefined),
    maybeQueueCountSummary: jest.fn().mockResolvedValue(false),
  };
  const runner = { kick: jest.fn() };
  const notifications = {
    usersWith: jest.fn().mockResolvedValue(['u-owner', 'u-manager', 'u-ravi']),
    deliver: jest.fn().mockResolvedValue(undefined),
  };
  const flags = {
    linkCaseEvidence: jest.fn().mockResolvedValue(undefined),
  };
  const config = {
    get: jest.fn((key: string) =>
      key === 'AI_MODEL_LOSS' ? 'gemini-3.8-flash' : 'gemini-3.5-flash',
    ),
  };
  const handler = new LossCaseHandler(
    evidence as unknown as LossEvidenceRepository,
    cases as unknown as LossCasesRepository,
    notifications as unknown as NotificationsService,
    flags as unknown as LossFlagService,
    runner as unknown as AiJobRunner,
    provider,
    config as unknown as ConfigService,
  );
  const recordUsage = jest.fn().mockResolvedValue(undefined);
  const context = {
    job: {
      id: 'job1',
      restaurantId: 'r1',
      createdByUserId: 'u-owner',
      kind: 'LOSS_CASE',
      context: 'POST_ONBOARDING',
      status: 'RUNNING',
      input: { varianceId: 'var1' },
      result: { pages: [], invoiceHeader: null, droppedRows: 0 },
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

  return { handler, context, cases, notifications, runner, recordUsage };
}

describe('LossCaseHandler', () => {
  it('opens the case, generates a valid narrative, records tokens and notifies minus named staff', async () => {
    const { handler, context, cases, notifications, recordUsage } = setup(
      new FakeProvider('ok', 0),
    );

    const outcome = await handler.run(context);

    expect(outcome).toEqual({ status: 'SUCCEEDED', errorCode: null });
    expect(cases.createCase).toHaveBeenCalledTimes(1);
    expect(recordUsage).toHaveBeenCalledWith(
      expect.objectContaining({ inputTokens: 1200, outputTokens: expect.any(Number) }),
    );
    expect(cases.saveNarrative).toHaveBeenCalledWith(
      'case1',
      expect.objectContaining({
        headline: expect.stringContaining('Paneer'),
        steps: expect.any(Array),
      }),
    );
    expect(notifications.usersWith).toHaveBeenCalledWith('r1', Permission.LOSS_MANAGE);
    expect(notifications.deliver).toHaveBeenCalledWith(
      'r1',
      ['u-owner', 'u-manager'],
      expect.objectContaining({
        type: NotificationType.LOSS_CASE_OPENED,
        entity: NotificationEntity.LOSS_CASE,
        entityId: 'case1',
      }),
      expect.objectContaining({ url: '/inventory/loss/cases/case1' }),
    );
    expect(cases.settleAnalysis).toHaveBeenCalledWith('a1');
  });

  it('retries up to 3 times when validation fails and succeeds on a valid attempt', async () => {
    const fake = new FakeProvider('ok', 0);
    const generate = jest
      .fn()
      .mockResolvedValueOnce({
        text: JSON.stringify({
          headline: 'Pattern linked to Suresh on 99% of shifts.',
          steps: [{ findingId: 'F1', sentence: 'Gap is 3.2 kg.' }],
          innocentExplanations: [],
        }),
        usage: { inputTokens: 100, outputTokens: 50 },
      })
      .mockResolvedValueOnce({
        text: 'not valid json',
        usage: { inputTokens: 100, outputTokens: 10 },
      })
      .mockImplementationOnce((req) => fake.generate(req));

    const provider: AiProvider = {
      name: 'mock',
      isAvailable: () => true,
      stream: fake.stream.bind(fake),
      generate,
    };
    const { handler, context, cases, recordUsage, notifications } = setup(provider);

    const outcome = await handler.run(context);

    expect(outcome).toEqual({ status: 'SUCCEEDED', errorCode: null });
    expect(generate).toHaveBeenCalledTimes(3);
    expect(recordUsage).toHaveBeenCalledTimes(3);
    expect(cases.saveNarrative).toHaveBeenCalledTimes(1);
    expect(cases.failNarrative).not.toHaveBeenCalled();
    expect(notifications.deliver).toHaveBeenCalledTimes(1);
  });

  it('marks the narrative FAILED after 3 invalid attempts and does not notify', async () => {
    const generate = jest.fn().mockResolvedValue({
      text: JSON.stringify({
        headline: 'Paneer gap is 99 kg linked to Vikram.',
        steps: [{ findingId: 'F99', sentence: 'Unknown.' }],
        innocentExplanations: [],
      }),
      usage: { inputTokens: 100, outputTokens: 40 },
    });
    const provider: AiProvider = {
      name: 'mock',
      isAvailable: () => true,
      stream: async function* () {},
      generate,
    };
    const { handler, context, cases, notifications } = setup(provider);

    const outcome = await handler.run(context);

    expect(outcome).toEqual({ status: 'FAILED', errorCode: 'INVALID_OUTPUT' });
    expect(generate).toHaveBeenCalledTimes(3);
    expect(cases.failNarrative).toHaveBeenCalledWith('case1', expect.any(String));
    expect(cases.saveNarrative).not.toHaveBeenCalled();
    expect(notifications.deliver).not.toHaveBeenCalled();
    expect(cases.settleAnalysis).toHaveBeenCalledWith('a1');
  });

  it('reuses an existing failed case on retry without recreating it', async () => {
    const existing = {
      id: 'case1',
      number: 7,
      narrativeStatus: 'FAILED',
      findings: {
        version: 1,
        ingredient: { id: 'paneer', name: 'Paneer', baseUnit: 'G' },
        window: { start: '2026-11-01T04:00:00Z', end: '2026-12-01T04:00:00Z', days: 30 },
        gap: { quantity: '3200', pct: '14.95', amount: '1024.00' },
        steps: [
          {
            id: 'F1',
            step: 1,
            type: 'stockMath',
            numbers: {
              opening: '6000',
              received: '26000',
              waste: '400',
              closing: '7000',
              actual: '24600',
              theoretical: '21400',
              gap: '3200',
              gapAmount: '1024.00',
            },
            records: [
              { type: 'count', id: 'l0', label: 'CS-0030' },
              { type: 'count', id: 'l1', label: 'CS-0031' },
            ],
          },
        ],
        confidence: 'LOW',
        estimates: { monthlyFoodCost: null, monthlyUnbilled: null },
        people: [],
      },
      namedUserIds: [],
      stockItem: { name: 'Paneer' },
    };
    const { handler, context, cases } = setup(new FakeProvider('ok', 0), existing);

    const outcome = await handler.run(context);

    expect(outcome).toEqual({ status: 'SUCCEEDED', errorCode: null });
    expect(cases.createCase).not.toHaveBeenCalled();
    expect(cases.saveNarrative).toHaveBeenCalledWith('case1', expect.any(Object));
  });

  it('kicks the runner when the last ready case queues the count summary', async () => {
    const { handler, context, cases, runner } = setup(new FakeProvider('ok', 0));
    cases.maybeQueueCountSummary.mockResolvedValue(true);

    const outcome = await handler.run(context);

    expect(outcome).toEqual({ status: 'SUCCEEDED', errorCode: null });
    expect(cases.maybeQueueCountSummary).toHaveBeenCalledWith('a1', 'u-owner');
    expect(runner.kick).toHaveBeenCalledTimes(1);
  });
});
