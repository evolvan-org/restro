import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { RateLimitModule } from '../common/rate-limit/rate-limit.module';
import { EmailModule } from '../email/email.module';
import { LossModule } from '../loss/loss.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { BillApprovalService } from './bill-approval.service';
import { BillsController } from './bills.controller';
import { BillsRepository } from './bills.repository';
import { BillsService } from './bills.service';

@Module({
  imports: [
    DatabaseModule,
    AuthorizationModule,
    NotificationsModule,
    LossModule,
    WhatsAppModule,
    RateLimitModule,
    EmailModule,
  ],
  controllers: [BillsController],
  providers: [BillsService, BillApprovalService, BillsRepository, WhatsAppSettingsRepository],
  exports: [BillsService, BillApprovalService],
})
export class BillsModule {}
