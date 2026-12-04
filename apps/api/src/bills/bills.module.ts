import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { BillsController } from './bills.controller';
import { BillsRepository } from './bills.repository';
import { BillsService } from './bills.service';

@Module({
  imports: [DatabaseModule, AuthorizationModule, NotificationsModule, WhatsAppModule],
  controllers: [BillsController],
  providers: [BillsService, BillsRepository, WhatsAppSettingsRepository],
  exports: [BillsService],
})
export class BillsModule {}
