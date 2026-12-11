import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { BillCancellationReasonsController } from './bill-cancellation-reasons.controller';
import { BillCancellationReasonsRepository } from './bill-cancellation-reasons.repository';
import { BillCancellationReasonsService } from './bill-cancellation-reasons.service';
import { RestaurantSettingsController } from './restaurant-settings.controller';
import { RestaurantSettingsRepository } from './restaurant-settings.repository';
import { RestaurantSettingsService } from './restaurant-settings.service';
import { WhatsAppSettingsController } from './whatsapp-settings.controller';
import { WhatsAppSettingsRepository } from './whatsapp-settings.repository';
import { WhatsAppSettingsService } from './whatsapp-settings.service';
import { WhatsAppWebhookController } from './whatsapp-webhook.controller';

@Module({
  imports: [DatabaseModule, AuthorizationModule, WhatsAppModule],
  controllers: [
    RestaurantSettingsController,
    BillCancellationReasonsController,
    WhatsAppSettingsController,
    WhatsAppWebhookController,
  ],
  providers: [
    RestaurantSettingsService,
    RestaurantSettingsRepository,
    BillCancellationReasonsService,
    BillCancellationReasonsRepository,
    WhatsAppSettingsService,
    WhatsAppSettingsRepository,
  ],
})
export class RestaurantModule {}
