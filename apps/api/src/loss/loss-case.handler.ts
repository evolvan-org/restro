import { Injectable, Logger } from '@nestjs/common';

import type { AiJobHandler, JobOutcome, JobRunContext } from '../ai/jobs/ai-job-runner';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { runDetection } from './engine/detection';
import { LossCasesRepository } from './loss-cases.repository';
import { LossEvidenceRepository } from './loss-evidence.repository';

export type LossCaseJobInput = { varianceId: string };

/**
 * `LOSS_CASE` job: one per CRITICAL ingredient of a submitted count. Loads the evidence, runs the
 * detection checks and opens the case (narrative PENDING; step 13 writes it). Idempotent on the
 * variance, so a restart mid-run never opens a second case.
 */
@Injectable()
export class LossCaseHandler implements AiJobHandler {
  readonly kind = 'LOSS_CASE' as const;
  private readonly logger = new Logger(LossCaseHandler.name);

  constructor(
    private readonly evidence: LossEvidenceRepository,
    private readonly cases: LossCasesRepository,
  ) {}

  async run({ job }: JobRunContext): Promise<JobOutcome> {
    const input = (job.input ?? {}) as Partial<LossCaseJobInput>;
    const variance = input.varianceId
      ? await this.cases.variance(job.restaurantId, input.varianceId)
      : null;
    if (!input.varianceId || !variance) return { status: 'FAILED', errorCode: 'INVALID_OUTPUT' };
    try {
      if (!(await this.cases.caseForVariance(input.varianceId))) {
        const evidence = await this.evidence.caseEvidence(job.restaurantId, input.varianceId);
        if (evidence) {
          const findings = runDetection(evidence);
          await this.cases.createCase({
            restaurantId: job.restaurantId,
            varianceId: input.varianceId,
            analysisId: variance.analysisId,
            stockItemId: variance.stockItemId,
            aiJobId: job.id,
            findings,
            confidence: findings.confidence,
          });
        }
      }
      await this.cases.settleAnalysis(variance.analysisId);
      return { status: 'SUCCEEDED', errorCode: null };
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
}
