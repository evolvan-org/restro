import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { LossAnalysisRepository } from './loss-analysis.repository';
import { LossAnalysisService } from './loss-analysis.service';
import { LossSettingsController } from './loss-settings.controller';
import { LossSettingsRepository } from './loss-settings.repository';
import { LossSettingsService } from './loss-settings.service';

/** Loss Detective (REST-94). */
@Module({
  imports: [DatabaseModule, AuthorizationModule],
  controllers: [LossSettingsController],
  providers: [
    LossSettingsService,
    LossSettingsRepository,
    LossAnalysisService,
    LossAnalysisRepository,
  ],
  exports: [LossSettingsService, LossAnalysisService],
})
export class LossModule {}
