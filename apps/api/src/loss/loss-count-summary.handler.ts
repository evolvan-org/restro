import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type AiJobErrorCode, lossCaseLabel, stockCountLabel } from '@rms/api-contract';

import type { AiJobHandler, JobOutcome, JobRunContext } from '../ai/jobs/ai-job-runner';
import {
  LOSS_COUNT_SUMMARY_SCHEMA,
  LOSS_NARRATIVE_SYSTEM,
  lossCountSummaryPrompt,
} from '../ai/prompts/prompts';
import {
  AI_PROVIDER,
  type AiProvider,
  AiUnavailableError,
  type AiUsage,
} from '../ai/provider/ai-provider';
import { parseJsonObject } from '../ai/streaming/json-array-stream';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import type { CaseFindings } from './engine/detection';
import { validateCountSummary } from './engine/narrative-validator';
import { LossCasesRepository } from './loss-cases.repository';

export type LossCountSummaryJobInput = { analysisId: string };

const MAX_SUMMARY_ATTEMPTS = 3;

type SummaryAttemptOutcome =
  { ok: true; summary: string } | { ok: false; errorCode: AiJobErrorCode; reason: string };

/**
 * `LOSS_COUNT_SUMMARY` job: one per analysed count, queued after every critical case narrative is
 * `READY`. Generates and validates a combined summary across all critical cases without blocking
 * or altering the per-case summaries.
 */
@Injectable()
export class LossCountSummaryHandler implements AiJobHandler {
  readonly kind = 'LOSS_COUNT_SUMMARY' as const;
  private readonly logger = new Logger(LossCountSummaryHandler.name);
  private readonly model: string;
  private readonly fallbackModel: string | undefined;

  constructor(
    private readonly cases: LossCasesRepository,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    config: ConfigService,
  ) {
    this.model = config.get<string>('AI_MODEL_LOSS') ?? 'gemini-3.8-flash';
    this.fallbackModel = config.get<string>('AI_MODEL_LOSS_FALLBACK');
  }

  async run({ job, signal, recordUsage }: JobRunContext): Promise<JobOutcome> {
    const input = (job.input ?? {}) as Partial<LossCountSummaryJobInput>;
    if (!input.analysisId) return { status: 'FAILED', errorCode: 'INVALID_OUTPUT' };

    const context = await this.cases.countSummaryContext(job.restaurantId, input.analysisId);
    if (!context) return { status: 'FAILED', errorCode: 'INVALID_OUTPUT' };

    const { analysis, cases } = context;
    if (cases.length === 0 || cases.some((c) => c.narrativeStatus !== 'READY')) {
      await this.cases.failCountSummary(analysis.id);
      return { status: 'FAILED', errorCode: 'INVALID_OUTPUT' };
    }

    try {
      const totalCriticalLoss = cases
        .reduce((sum, c) => sum + (c.variance.lossAmount ? Number(c.variance.lossAmount) : 0), 0)
        .toFixed(2);
      const casesFindings = cases.map((c) => c.findings as unknown as CaseFindings);
      const promptInput = {
        countLabel: stockCountLabel(analysis.count.number),
        criticalCount: cases.length,
        totalCriticalLoss,
        cases: cases.map((c) => {
          const narrativeObj =
            c.narrative && typeof c.narrative === 'object' && !Array.isArray(c.narrative)
              ? (c.narrative as { headline?: unknown })
              : null;
          return {
            caseNumber: lossCaseLabel(c.number),
            ingredient: c.stockItem.name,
            lossAmount: c.variance.lossAmount?.toFixed(2) ?? null,
            headline: typeof narrativeObj?.headline === 'string' ? narrativeObj.headline : null,
            findings: c.findings,
          };
        }),
      };

      const outcome = await this.generateSummary(
        promptInput,
        casesFindings,
        [cases.length, Number(totalCriticalLoss)],
        signal,
        recordUsage,
      );
      if (outcome.ok) {
        await this.cases.saveCountSummary(analysis.id, outcome.summary);
        return { status: 'SUCCEEDED', errorCode: null };
      }

      await this.cases.failCountSummary(analysis.id);
      return { status: 'FAILED', errorCode: outcome.errorCode };
    } catch (error) {
      this.logger.error('Count summary generation failed', {
        jobId: job.id,
        analysisId: analysis.id,
        ...errorDiagnostics(error),
      });
      await this.cases.failCountSummary(analysis.id);
      return { status: 'FAILED', errorCode: 'AI_UNAVAILABLE' };
    }
  }

  private async generateSummary(
    promptInput: Parameters<typeof lossCountSummaryPrompt>[0],
    casesFindings: CaseFindings[],
    extraNumbers: number[],
    signal: AbortSignal,
    recordUsage: (usage: AiUsage) => Promise<void>,
  ): Promise<SummaryAttemptOutcome> {
    if (!this.provider.isAvailable()) {
      return { ok: false, errorCode: 'AI_UNAVAILABLE', reason: 'AI provider unavailable' };
    }

    let lastErrorCode: AiJobErrorCode = 'INVALID_OUTPUT';
    let lastReason = 'Count summary validation failed';

    for (let attempt = 1; attempt <= MAX_SUMMARY_ATTEMPTS; attempt += 1) {
      if (signal.aborted) {
        return { ok: false, errorCode: 'CANCELLED', reason: 'Job cancelled' };
      }
      try {
        const { text, usage } = await this.provider.generate({
          task: 'loss-narrative',
          model: this.model,
          fallbackModel: this.fallbackModel,
          system: LOSS_NARRATIVE_SYSTEM,
          prompt: lossCountSummaryPrompt(promptInput),
          responseSchema: LOSS_COUNT_SUMMARY_SCHEMA,
          temperature: 0.2,
          signal,
        });
        await recordUsage(usage);

        const parsed = parseJsonObject(text);
        const checked = validateCountSummary(parsed, casesFindings, extraNumbers);
        if (checked.ok) {
          return { ok: true, summary: checked.summary };
        }
        lastErrorCode = 'INVALID_OUTPUT';
        // The validator's reasons quote the model's words: count them, never log or store them.
        lastReason = 'Count summary validation failed';
        this.logger.warn(
          `Loss count summary attempt ${attempt}/${MAX_SUMMARY_ATTEMPTS} rejected (${checked.reasons.length} reason(s))`,
        );
      } catch (error) {
        if (signal.aborted) {
          return { ok: false, errorCode: 'CANCELLED', reason: 'Job cancelled' };
        }
        const unavailable = error instanceof AiUnavailableError;
        lastErrorCode = unavailable ? 'AI_UNAVAILABLE' : 'INVALID_OUTPUT';
        lastReason = unavailable ? 'AI provider unavailable' : 'Count summary generation error';
        this.logger.warn(
          `Loss count summary attempt ${attempt}/${MAX_SUMMARY_ATTEMPTS} failed`,
          errorDiagnostics(error),
        );
        if (unavailable && !this.provider.isAvailable()) break;
      }
    }

    return { ok: false, errorCode: lastErrorCode, reason: lastReason };
  }
}
