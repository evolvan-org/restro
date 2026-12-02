import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type AiJobErrorCode, lossCaseLabel, type LossNarrative } from '@rms/api-contract';
import { NotificationEntity, NotificationType } from '@rms/db';
import { Permission } from '@rms/permissions';

import {
  type AiJobHandler,
  AiJobRunner,
  type JobOutcome,
  type JobRunContext,
} from '../ai/jobs/ai-job-runner';
import {
  LOSS_NARRATIVE_SCHEMA,
  LOSS_NARRATIVE_SYSTEM,
  lossNarrativePrompt,
} from '../ai/prompts/prompts';
import {
  AI_PROVIDER,
  type AiProvider,
  AiUnavailableError,
  type AiUsage,
} from '../ai/provider/ai-provider';
import { parseJsonObject } from '../ai/streaming/json-array-stream';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { NotificationsService } from '../notifications/notifications.service';
import { type CaseFindings, runDetection } from './engine/detection';
import { validateNarrative } from './engine/narrative-validator';
import { LossCasesRepository } from './loss-cases.repository';
import { LossEvidenceRepository } from './loss-evidence.repository';
import { LossFlagService } from './loss-flag.service';

export type LossCaseJobInput = { varianceId: string };

const MAX_NARRATIVE_ATTEMPTS = 3;

type NarrativeAttemptOutcome =
  { ok: true; narrative: LossNarrative } | { ok: false; errorCode: AiJobErrorCode; reason: string };

/**
 * `LOSS_CASE` job: one per CRITICAL ingredient of a submitted count. Loads the evidence, runs the
 * detection checks and opens the case (idempotent on the variance), then generates and validates
 * the AI narrative (up to 3 attempts) and notifies `loss:manage` holders minus named staff.
 */
@Injectable()
export class LossCaseHandler implements AiJobHandler {
  readonly kind = 'LOSS_CASE' as const;
  private readonly logger = new Logger(LossCaseHandler.name);
  private readonly model: string;
  private readonly fallbackModel: string | undefined;

  constructor(
    private readonly evidence: LossEvidenceRepository,
    private readonly cases: LossCasesRepository,
    private readonly notifications: NotificationsService,
    private readonly flags: LossFlagService,
    private readonly runner: AiJobRunner,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    config: ConfigService,
  ) {
    this.model = config.get<string>('AI_MODEL_LOSS') ?? 'gemini-3.8-flash';
    this.fallbackModel = config.get<string>('AI_MODEL_LOSS_FALLBACK');
  }

  async run({ job, signal, recordUsage }: JobRunContext): Promise<JobOutcome> {
    const input = (job.input ?? {}) as Partial<LossCaseJobInput>;
    const variance = input.varianceId
      ? await this.cases.variance(job.restaurantId, input.varianceId)
      : null;
    if (!input.varianceId || !variance) return { status: 'FAILED', errorCode: 'INVALID_OUTPUT' };

    try {
      const target = await this.ensureCase(job.restaurantId, job.id, input.varianceId, variance);
      if (!target || target.alreadyReady) {
        await this.cases.settleAnalysis(variance.analysisId);
        if (await this.cases.maybeQueueCountSummary(variance.analysisId, job.createdByUserId)) {
          this.runner.kick();
        }
        return { status: 'SUCCEEDED', errorCode: null };
      }

      const outcome = await this.generateNarrative(target.findings, signal, recordUsage);
      if (outcome.ok) {
        await this.cases.saveNarrative(target.id, outcome.narrative);
        await this.notifyCaseOpened(
          job.restaurantId,
          target.id,
          target.number,
          target.stockItemName,
          target.namedUserIds,
          outcome.narrative.headline,
        );
        await this.cases.settleAnalysis(variance.analysisId);
        if (await this.cases.maybeQueueCountSummary(variance.analysisId, job.createdByUserId)) {
          this.runner.kick();
        }
        return { status: 'SUCCEEDED', errorCode: null };
      }

      await this.cases.failNarrative(target.id, outcome.reason);
      await this.cases.settleAnalysis(variance.analysisId);
      return { status: 'FAILED', errorCode: outcome.errorCode };
    } catch (error) {
      this.logger.error('Loss case could not be opened', {
        jobId: job.id,
        varianceId: input.varianceId,
        ...errorDiagnostics(error),
      });
      await this.cases.failAnalysis(variance.analysisId);
      return { status: 'FAILED', errorCode: 'AI_UNAVAILABLE' };
    }
  }

  private async ensureCase(
    restaurantId: string,
    aiJobId: string,
    varianceId: string,
    variance: { analysisId: string; stockItemId: string },
  ): Promise<{
    id: string;
    number: number;
    stockItemName: string;
    findings: CaseFindings;
    namedUserIds: string[];
    alreadyReady: boolean;
  } | null> {
    const existing = await this.cases.caseForVariance(varianceId);
    if (existing) {
      return {
        id: existing.id,
        number: existing.number,
        stockItemName: existing.stockItem.name,
        findings: existing.findings as unknown as CaseFindings,
        namedUserIds: existing.namedUserIds,
        alreadyReady: existing.narrativeStatus === 'READY',
      };
    }

    const evidence = await this.evidence.caseEvidence(restaurantId, varianceId);
    if (!evidence) return null;

    const findings = runDetection(evidence);
    const created = await this.cases.createCase({
      restaurantId,
      varianceId,
      analysisId: variance.analysisId,
      stockItemId: variance.stockItemId,
      aiJobId,
      findings,
      confidence: findings.confidence,
    });
    await this.flags.linkCaseEvidence(
      restaurantId,
      created.id,
      findings.steps.flatMap((step) => step.records),
    );
    return {
      id: created.id,
      number: created.number,
      stockItemName: findings.ingredient.name,
      findings,
      namedUserIds: findings.people.map((p) => p.id),
      alreadyReady: false,
    };
  }

  private async generateNarrative(
    findings: CaseFindings,
    signal: AbortSignal,
    recordUsage: (usage: AiUsage) => Promise<void>,
  ): Promise<NarrativeAttemptOutcome> {
    if (!this.provider.isAvailable()) {
      return { ok: false, errorCode: 'AI_UNAVAILABLE', reason: 'AI provider unavailable' };
    }

    let lastErrorCode: AiJobErrorCode = 'INVALID_OUTPUT';
    let lastReason = 'Narrative validation failed';

    for (let attempt = 1; attempt <= MAX_NARRATIVE_ATTEMPTS; attempt += 1) {
      if (signal.aborted) {
        return { ok: false, errorCode: 'CANCELLED', reason: 'Job cancelled' };
      }
      try {
        const { text, usage } = await this.provider.generate({
          task: 'loss-narrative',
          model: this.model,
          fallbackModel: this.fallbackModel,
          system: LOSS_NARRATIVE_SYSTEM,
          prompt: lossNarrativePrompt(findings),
          responseSchema: LOSS_NARRATIVE_SCHEMA,
          temperature: 0.2,
          signal,
        });
        await recordUsage(usage);

        const parsed = parseJsonObject(text);
        const checked = validateNarrative(parsed, findings);
        if (checked.ok) {
          return { ok: true, narrative: checked.narrative };
        }
        lastErrorCode = 'INVALID_OUTPUT';
        lastReason = checked.reasons.slice(0, 3).join('; ');
        this.logger.warn(
          `Loss narrative attempt ${attempt}/${MAX_NARRATIVE_ATTEMPTS} rejected: ${lastReason}`,
        );
      } catch (error) {
        if (signal.aborted) {
          return { ok: false, errorCode: 'CANCELLED', reason: 'Job cancelled' };
        }
        if (error instanceof AiUnavailableError) {
          lastErrorCode = 'AI_UNAVAILABLE';
          lastReason = error.message;
          this.logger.warn(
            `Loss narrative attempt ${attempt}/${MAX_NARRATIVE_ATTEMPTS} unavailable: ${error.message}`,
          );
          if (!this.provider.isAvailable()) break;
        } else {
          lastErrorCode = 'INVALID_OUTPUT';
          lastReason = error instanceof Error ? error.message : 'Narrative generation error';
          this.logger.warn(
            `Loss narrative attempt ${attempt}/${MAX_NARRATIVE_ATTEMPTS} failed: ${lastReason}`,
          );
        }
      }
    }

    return { ok: false, errorCode: lastErrorCode, reason: lastReason };
  }

  private async notifyCaseOpened(
    restaurantId: string,
    caseId: string,
    caseNumber: number,
    stockItemName: string,
    namedUserIds: readonly string[],
    headline: string,
  ): Promise<void> {
    try {
      const recipients = (
        await this.notifications.usersWith(restaurantId, Permission.LOSS_MANAGE)
      ).filter((userId) => !namedUserIds.includes(userId));
      await this.notifications.deliver(
        restaurantId,
        recipients,
        {
          type: NotificationType.LOSS_CASE_OPENED,
          title: `${lossCaseLabel(caseNumber)} · ${stockItemName}`,
          body: headline,
          entity: NotificationEntity.LOSS_CASE,
          entityId: caseId,
          tableId: null,
        },
        { url: `/inventory/loss/cases/${caseId}`, tag: `loss-case-${caseId}` },
      );
    } catch (error) {
      this.logger.warn('Loss case notification failed', errorDiagnostics(error));
    }
  }
}
