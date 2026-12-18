import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { DayClosingController } from './day-closing.controller';
import { DayClosingNotifier } from './day-closing.notifier';
import { DayClosingRepository } from './day-closing.repository';
import { DayClosingService } from './day-closing.service';

/** Day closing and business-day reconciliation (REST-131). */
@Module({
  imports: [DatabaseModule, AuthorizationModule, NotificationsModule, WhatsAppModule],
  controllers: [DayClosingController],
  providers: [
    DayClosingService,
    DayClosingRepository,
    DayClosingNotifier,
    WhatsAppSettingsRepository,
  ],
  exports: [DayClosingService],
})
export class DayClosingModule {}
