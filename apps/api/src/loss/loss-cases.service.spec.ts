import { BadRequestException, ConflictException } from '@nestjs/common';
import { Permission } from '@rms/permissions';

import type { AiJobRunner } from '../ai/jobs/ai-job-runner';
import type { AiRateLimitService } from '../ai/usage/ai-rate-limit.service';
import type { Actor } from '../common/auth/authenticated-request';
import type { NotificationsService } from '../notifications/notifications.service';
import type { LossCasesRepository } from './loss-cases.repository';
import { LossCasesService } from './loss-cases.service';
import type { LossReadService } from './loss-read.service';

const actor: Actor = {
  userId: 'u-owner',
  restaurantId: 'r1',
  roleId: 'role',
  role: 'MANAGER',
  isOwner: false,
  permissions: [Permission.LOSS_READ, Permission.LOSS_MANAGE],
  emailVerifiedAt: null,
};

function state(overrides: Record<string, unknown> = {}) {
  return {
    id: 'case1',
    number: 7,
    varianceId: 'var1',
    status: 'OPEN',
    narrativeStatus: 'READY',
    actions: {},
    namedUserIds: ['u-ravi'],
    stockItem: {
      id: 'paneer',
      name: 'Paneer',
      isActive: true,
      baseUnit: 'G',
      openedAt: new Date(),
      spotCountUntil: null as Date | null,
    },
    restaurant: { timezone: 'Asia/Kolkata', stockCountBlindDefault: true },
    ...overrides,
  };
}

function setup(current = state()) {
  const cases = {
    caseState: jest.fn().mockResolvedValue(current),
    update: jest.fn(),
    recountDraft: jest.fn().mockResolvedValue({ countId: 'count9', created: true }),
    setSpotCountUntil: jest.fn(),
    requeueNarrative: jest.fn().mockResolvedValue('job9'),
    countSummaryContext: jest.fn().mockResolvedValue({
      analysis: { id: 'a1', summaryStatus: 'FAILED', count: { number: 31 } },
      cases: [{ id: 'case1', narrativeStatus: 'READY' }],
    }),
    requeueCountSummary: jest.fn().mockResolvedValue('job10'),
  };
  const read = {
    caseFile: jest.fn().mockResolvedValue({ id: 'case1' }),
    analysis: jest.fn().mockResolvedValue({ id: 'a1' }),
  };
  const notifications = {
    usersWith: jest.fn().mockResolvedValue(['u-owner', 'u-manager']),
    deliver: jest.fn(),
  };
  const runner = { kick: jest.fn() };
  const service = new LossCasesService(
    cases as unknown as LossCasesRepository,
    read as unknown as LossReadService,
    notifications as unknown as NotificationsService,
    runner as unknown as AiJobRunner,
    { consume: jest.fn() } as unknown as AiRateLimitService,
  );
  return { service, cases, read, notifications, runner };
}

describe('LossCasesService', () => {
  it('records a status change with its note', async () => {
    const { service, cases, read } = setup();
    await service.setStatus(actor, 'case1', { status: 'RESOLVED', note: 'Talked to the team' });
    expect(cases.update).toHaveBeenCalledWith(
      'case1',
      { status: 'RESOLVED' },
      expect.objectContaining({
        kind: 'STATUS_CHANGED',
        note: 'Talked to the team',
        data: { from: 'OPEN', to: 'RESOLVED' },
      }),
    );
    expect(read.caseFile).toHaveBeenCalledWith(actor, 'case1', false);
  });

  it('refuses the status the case already has', async () => {
    await expect(
      setup().service.setStatus(actor, 'case1', { status: 'OPEN' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('assigns only to Loss Detective users', async () => {
    const { service } = setup();
    await expect(
      service.assign(actor, 'case1', { assigneeId: 'u-captain' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('requests a recount and tells the counters, not the requester', async () => {
    const { service, cases, notifications } = setup();
    await service.act(actor, 'case1', { action: 'recount' });
    expect(cases.recountDraft).toHaveBeenCalledWith(
      expect.objectContaining({ stockItemId: 'paneer', blind: true, note: 'Recount for LD-0007' }),
    );
    expect(notifications.usersWith).toHaveBeenCalledWith('r1', Permission.STOCK_COUNT_WRITE);
    expect(notifications.deliver).toHaveBeenCalledWith(
      'r1',
      ['u-manager'],
      expect.objectContaining({ title: 'Recount requested', entityId: 'count9' }),
      expect.objectContaining({ url: '/inventory/stock-count/count9' }),
    );
    expect(cases.update).toHaveBeenCalledWith(
      'case1',
      { actions: { recount: expect.objectContaining({ countId: 'count9' }) } },
      expect.objectContaining({ kind: 'ACTION' }),
    );
  });

  it('never shortens a longer spot count', async () => {
    const until = new Date('2099-01-01T00:00:00Z');
    const { service, cases } = setup(
      state({ stockItem: { ...state().stockItem, spotCountUntil: until } }),
    );
    await service.act(actor, 'case1', { action: 'spot-count', days: 3 });
    expect(cases.setSpotCountUntil).not.toHaveBeenCalled();
    expect(cases.update).toHaveBeenCalled();
  });

  it('ticks a talk only for someone named in the case', async () => {
    const { service, cases } = setup();
    await expect(
      service.act(actor, 'case1', {
        action: 'checklist',
        item: 'talk',
        key: '00000000-0000-4000-8000-000000000000',
        done: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.act(actor, 'case1', { action: 'checklist', item: 'cctv', done: true });
    expect(cases.update).toHaveBeenCalledWith(
      'case1',
      { actions: { checklist: { cctv: expect.objectContaining({ done: true }) } } },
      expect.objectContaining({ data: { action: 'checklist', item: 'cctv', done: true } }),
    );
  });

  it('refuses a recount of an archived ingredient', async () => {
    const { service } = setup(state({ stockItem: { ...state().stockItem, isActive: false } }));
    await expect(service.act(actor, 'case1', { action: 'recount' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('requeues a failed narrative and kicks the runner', async () => {
    const { service, cases, runner, read } = setup(state({ narrativeStatus: 'FAILED' }));
    await service.retryNarrative(actor, 'case1');
    expect(cases.requeueNarrative).toHaveBeenCalledWith({
      restaurantId: 'r1',
      userId: 'u-owner',
      caseId: 'case1',
      varianceId: 'var1',
    });
    expect(runner.kick).toHaveBeenCalledTimes(1);
    expect(read.caseFile).toHaveBeenCalledWith(actor, 'case1', false);
  });

  it('refuses narrative retry when already ready or pending', async () => {
    await expect(setup().service.retryNarrative(actor, 'case1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(
      setup(state({ narrativeStatus: 'PENDING' })).service.retryNarrative(actor, 'case1'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('re-queues the combined count summary when FAILED and all cases are READY', async () => {
    const { service, cases, read, runner } = setup();

    await service.retrySummary(actor, 'a1');

    expect(cases.requeueCountSummary).toHaveBeenCalledWith({
      restaurantId: 'r1',
      userId: 'u-owner',
      analysisId: 'a1',
    });
    expect(runner.kick).toHaveBeenCalledTimes(1);
    expect(read.analysis).toHaveBeenCalledWith(actor, 'a1');
  });

  it('refuses count summary retry when already READY, PENDING, or a case is not READY', async () => {
    const { service, cases } = setup();

    cases.countSummaryContext.mockResolvedValueOnce({
      analysis: { id: 'a1', summaryStatus: 'READY', count: { number: 31 } },
      cases: [{ id: 'case1', narrativeStatus: 'READY' }],
    });
    await expect(service.retrySummary(actor, 'a1')).rejects.toBeInstanceOf(ConflictException);

    cases.countSummaryContext.mockResolvedValueOnce({
      analysis: { id: 'a1', summaryStatus: 'PENDING', count: { number: 31 } },
      cases: [{ id: 'case1', narrativeStatus: 'READY' }],
    });
    await expect(service.retrySummary(actor, 'a1')).rejects.toBeInstanceOf(ConflictException);

    cases.countSummaryContext.mockResolvedValueOnce({
      analysis: { id: 'a1', summaryStatus: 'FAILED', count: { number: 31 } },
      cases: [{ id: 'case1', narrativeStatus: 'FAILED' }],
    });
    await expect(service.retrySummary(actor, 'a1')).rejects.toBeInstanceOf(ConflictException);
  });
});
