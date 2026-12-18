import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { GuestStatisticsController } from './guest-statistics.controller';
import { GuestStatisticsRepository } from './guest-statistics.repository';
import { GuestStatisticsService } from './guest-statistics.service';

@Module({
  imports: [DatabaseModule, AuthorizationModule],
  controllers: [GuestStatisticsController],
  providers: [GuestStatisticsService, GuestStatisticsRepository],
})
export class GuestStatisticsModule {}
