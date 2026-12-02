import { Module, type OnModuleInit } from '@nestjs/common';

import { AiModule } from '../ai/ai.module';
import { AiJobRunner } from '../ai/jobs/ai-job-runner';
import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { LossAnalysisRepository } from './loss-analysis.repository';
import { LossAnalysisService } from './loss-analysis.service';
import { LossCaseHandler } from './loss-case.handler';
import { LossCasesRepository } from './loss-cases.repository';
import { LossEvidenceRepository } from './loss-evidence.repository';
import { LossSettingsController } from './loss-settings.controller';
import { LossSettingsRepository } from './loss-settings.repository';
import { LossSettingsService } from './loss-settings.service';

/** Loss Detective (REST-94). */
@Module({
  imports: [DatabaseModule, AuthorizationModule, AiModule],
  controllers: [LossSettingsController],
  providers: [
    LossSettingsService,
    LossSettingsRepository,
    LossAnalysisService,
    LossAnalysisRepository,
    LossEvidenceRepository,
    LossCasesRepository,
    LossCaseHandler,
  ],
  exports: [LossSettingsService, LossAnalysisService],
})
export class LossModule implements OnModuleInit {
  constructor(
    private readonly runner: AiJobRunner,
    private readonly caseHandler: LossCaseHandler,
  ) {}

  onModuleInit(): void {
    this.runner.register([this.caseHandler]);
  }
}
