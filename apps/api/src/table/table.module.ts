import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DiningSectionsController } from './dining-sections/dining-sections.controller';
import { DiningSectionsRepository } from './dining-sections/dining-sections.repository';
import { DiningSectionsService } from './dining-sections/dining-sections.service';
import { TablesController } from './tables.controller';
import { TablesRepository } from './tables.repository';
import { TablesService } from './tables.service';

@Module({
  imports: [DatabaseModule, AuthorizationModule, NotificationsModule],
  controllers: [DiningSectionsController, TablesController],
  providers: [DiningSectionsService, DiningSectionsRepository, TablesService, TablesRepository],
})
export class TableModule {}
