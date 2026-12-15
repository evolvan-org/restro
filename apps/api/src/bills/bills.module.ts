import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { LossModule } from '../loss/loss.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { BillsController } from './bills.controller';
import { BillsRepository } from './bills.repository';
import { BillsService } from './bills.service';

@Module({
  imports: [DatabaseModule, AuthorizationModule, NotificationsModule, LossModule, WhatsAppModule],
  controllers: [BillsController],
  providers: [BillsService, BillsRepository, WhatsAppSettingsRepository],
  exports: [BillsService],
})
export class BillsModule {}
