import { Module, type OnModuleInit } from '@nestjs/common';

import { AiModule } from '../ai/ai.module';
import { AiJobRunner } from '../ai/jobs/ai-job-runner';
import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { LossController } from './loss.controller';
import { LossAnalysisRepository } from './loss-analysis.repository';
import { LossAnalysisService } from './loss-analysis.service';
import { LossCaseHandler } from './loss-case.handler';
import { LossCasesRepository } from './loss-cases.repository';
import { LossCasesService } from './loss-cases.service';
import { LossCountSummaryHandler } from './loss-count-summary.handler';
import { LossDrawerRepository } from './loss-drawer.repository';
import { LossDrawerService } from './loss-drawer.service';
import { LossEvidenceRepository } from './loss-evidence.repository';
import { LossFlagService } from './loss-flag.service';
import { LossFlagsRepository } from './loss-flags.repository';
import { LossReadRepository } from './loss-read.repository';
import { LossReadService } from './loss-read.service';
import { LossSettingsController } from './loss-settings.controller';
import { LossSettingsRepository } from './loss-settings.repository';
import { LossSettingsService } from './loss-settings.service';

/** Loss Detective (REST-94). */
@Module({
  imports: [DatabaseModule, AuthorizationModule, AiModule, NotificationsModule],
  controllers: [LossSettingsController, LossController],
  providers: [
    LossSettingsService,
    LossSettingsRepository,
    LossAnalysisService,
    LossAnalysisRepository,
    LossEvidenceRepository,
    LossCasesRepository,
    LossCaseHandler,
    LossCountSummaryHandler,
    LossReadRepository,
    LossReadService,
    LossCasesService,
    LossDrawerRepository,
    LossDrawerService,
    LossFlagsRepository,
    LossFlagService,
  ],
  exports: [LossSettingsService, LossAnalysisService, LossFlagService],
})
export class LossModule implements OnModuleInit {
  constructor(
    private readonly runner: AiJobRunner,
    private readonly caseHandler: LossCaseHandler,
    private readonly countSummaryHandler: LossCountSummaryHandler,
  ) {}

  onModuleInit(): void {
    this.runner.register([this.caseHandler, this.countSummaryHandler]);
  }
}
