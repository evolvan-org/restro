import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WasteController } from './waste.controller';
import { WasteRepository } from './waste.repository';
import { WasteService } from './waste.service';
import { WastePhotoStore } from './waste-photo.store';
import { WastePhotoSweeper } from './waste-photo.sweeper';
import { WasteSettingsService } from './waste-settings.service';

@Module({
  imports: [DatabaseModule, AuthorizationModule, NotificationsModule],
  controllers: [WasteController],
  providers: [
    WasteService,
    WasteSettingsService,
    WasteRepository,
    WastePhotoStore,
    WastePhotoSweeper,
  ],
  exports: [WasteService],
})
export class WasteModule {}
