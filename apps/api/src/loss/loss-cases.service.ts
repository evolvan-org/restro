import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type AssignLossCaseRequest,
  type ExportLossCaseRequest,
  type LossAnalysisDetail,
  type LossCaseActionRequest,
  type LossCaseActionsState,
  type LossCaseDetail,
  lossCaseLabel,
  type UpdateLossCaseStatusRequest,
} from '@rms/api-contract';
import { NotificationEntity, NotificationType, type Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import { AiJobRunner } from '../ai/jobs/ai-job-runner';
import { AiRateLimitService } from '../ai/usage/ai-rate-limit.service';
import type { Actor } from '../common/auth/authenticated-request';
import { NotificationsService } from '../notifications/notifications.service';
import { toLossCaseActions } from './loss.mapper';
import { LossCasesRepository } from './loss-cases.repository';
import { LossReadService } from './loss-read.service';

/** YYYY-MM-DD in a timezone, `days` after today. */
function localDay(timeZone: string, days = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

/** Case review and actions (`loss:manage`). Every change writes an audit event. */
@Injectable()
export class LossCasesService {
  constructor(
    private readonly cases: LossCasesRepository,
    private readonly read: LossReadService,
    private readonly notifications: NotificationsService,
    private readonly runner: AiJobRunner,
    private readonly rateLimit: AiRateLimitService,
  ) {}

  async setStatus(
    actor: Actor,
    id: string,
    input: UpdateLossCaseStatusRequest,
  ): Promise<LossCaseDetail> {
    const state = await this.require(actor, id);
    if (state.status === input.status) {
      throw new ConflictException(
        `The case is already ${input.status.toLowerCase().replace('_', ' ')}`,
      );
    }
    await this.cases.update(
      id,
      { status: input.status },
      {
        actorId: actor.userId,
        kind: 'STATUS_CHANGED',
        note: input.note || null,
        data: { from: state.status, to: input.status },
      },
    );
    return this.read.caseFile(actor, id, false);
  }

  async assign(actor: Actor, id: string, input: AssignLossCaseRequest): Promise<LossCaseDetail> {
    await this.require(actor, id);
    if (input.assigneeId) {
      const allowed = await this.notifications.usersWith(actor.restaurantId, Permission.LOSS_READ);
      if (!allowed.includes(input.assigneeId)) {
        throw new BadRequestException('Assign the case to an active Loss Detective user');
      }
    }
    await this.cases.update(
      id,
      input.assigneeId
        ? { assignee: { connect: { id: input.assigneeId } } }
        : { assignee: { disconnect: true } },
      { actorId: actor.userId, kind: 'ASSIGNED', data: { assigneeId: input.assigneeId } },
    );
    return this.read.caseFile(actor, id, false);
  }

  async addNote(actor: Actor, id: string, note: string): Promise<LossCaseDetail> {
    await this.require(actor, id);
    await this.cases.update(id, {}, { actorId: actor.userId, kind: 'NOTE', note });
    return this.read.caseFile(actor, id, false);
  }

  /** The PDF is built in the browser; this keeps the audit trail. */
  async recordExport(
    actor: Actor,
    id: string,
    input: ExportLossCaseRequest,
  ): Promise<LossCaseDetail> {
    await this.require(actor, id);
    await this.cases.update(
      id,
      {},
      { actorId: actor.userId, kind: 'EXPORTED', data: input as Prisma.InputJsonObject },
    );
    return this.read.caseFile(actor, id, false);
  }

  async act(actor: Actor, id: string, input: LossCaseActionRequest): Promise<LossCaseDetail> {
    const state = await this.require(actor, id);
    const actions = toLossCaseActions(state.actions);
    const stamp = { by: actor.userId, at: new Date().toISOString() };
    const label = lossCaseLabel(state.number);
    let next: LossCaseActionsState;
    let data: Prisma.InputJsonObject;

    if (input.action === 'recount') {
      const item = state.stockItem;
      if (!item.isActive || !item.baseUnit || !item.openedAt) {
        throw new ConflictException(`“${item.name}” can't be counted any more`);
      }
      const { countId, created } = await this.cases.recountDraft({
        restaurantId: actor.restaurantId,
        stockItemId: item.id,
        actorId: actor.userId,
        blind: state.restaurant.stockCountBlindDefault,
        note: `Recount for ${label}`,
      });
      next = { ...actions, recount: { countId, ...stamp } };
      data = { action: 'recount', countId, created };
      const recipients = (
        await this.notifications.usersWith(actor.restaurantId, Permission.STOCK_COUNT_WRITE)
      ).filter((userId) => userId !== actor.userId);
      await this.notifications.deliver(
        actor.restaurantId,
        recipients,
        {
          type: NotificationType.STOCK_COUNT_RECOUNT,
          title: 'Recount requested',
          body: `Please recount ${item.name} (${label}).`,
          entity: NotificationEntity.STOCK_COUNT,
          entityId: countId,
          tableId: null,
        },
        { url: `/inventory/stock-count/${countId}`, tag: `recount-${countId}` },
      );
    } else if (input.action === 'spot-count') {
      const until = localDay(state.restaurant.timezone, input.days - 1);
      const current = state.stockItem.spotCountUntil?.toISOString().slice(0, 10);
      // Never shorten a daily spot count another case asked for.
      if (!current || current < until) {
        await this.cases.setSpotCountUntil(state.stockItem.id, new Date(`${until}T00:00:00Z`));
      }
      next = { ...actions, spotCount: { until, days: input.days, ...stamp } };
      data = { action: 'spot-count', days: input.days, until };
    } else {
      if (input.key && (input.item !== 'talk' || !state.namedUserIds.includes(input.key))) {
        throw new BadRequestException('Tick a talk for someone named in the case');
      }
      const key = input.item === 'talk' && input.key ? `talk:${input.key}` : input.item;
      next = {
        ...actions,
        checklist: { ...actions.checklist, [key]: { done: input.done, ...stamp } },
      };
      data = { action: 'checklist', item: key, done: input.done };
    }

    await this.cases.update(
      id,
      { actions: next as Prisma.InputJsonObject },
      { actorId: actor.userId, kind: 'ACTION', data },
    );
    return this.read.caseFile(actor, id, false);
  }

  /** Re-queues a LOSS_CASE job to retry AI narrative generation. */
  async retryNarrative(actor: Actor, id: string): Promise<LossCaseDetail> {
    await this.rateLimit.consume(actor, 'loss-retry-narrative');
    const state = await this.require(actor, id);
    if (state.narrativeStatus === 'READY') {
      throw new ConflictException('The AI summary is already ready');
    }
    if (state.narrativeStatus === 'PENDING') {
      throw new ConflictException('The AI summary is already being written');
    }
    await this.cases.requeueNarrative({
      restaurantId: actor.restaurantId,
      userId: actor.userId,
      caseId: state.id,
      varianceId: state.varianceId,
    });
    this.runner.kick();
    return this.read.caseFile(actor, id, false);
  }

  /** Re-queues a LOSS_COUNT_SUMMARY job to retry combined summary generation. */
  async retrySummary(actor: Actor, analysisId: string): Promise<LossAnalysisDetail> {
    await this.rateLimit.consume(actor, 'loss-retry-summary');
    const context = await this.cases.countSummaryContext(actor.restaurantId, analysisId);
    if (!context) throw new NotFoundException('Analysis not found');
    if (context.analysis.summaryStatus === 'READY') {
      throw new ConflictException('The combined AI summary is already ready');
    }
    if (context.analysis.summaryStatus === 'PENDING') {
      throw new ConflictException('The combined AI summary is already being written');
    }
    if (context.cases.length === 0 || context.cases.some((c) => c.narrativeStatus !== 'READY')) {
      throw new ConflictException('All critical case summaries must be ready first');
    }
    await this.cases.requeueCountSummary({
      restaurantId: actor.restaurantId,
      userId: actor.userId,
      analysisId,
    });
    this.runner.kick();
    return this.read.analysis(actor, analysisId);
  }

  private async require(actor: Actor, id: string) {
    const state = await this.cases.caseState(actor.restaurantId, id);
    if (!state) throw new NotFoundException('Case not found');
    return state;
  }
}
