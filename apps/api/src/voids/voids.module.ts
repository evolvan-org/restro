import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { LossModule } from '../loss/loss.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { ThermalPrintingModule } from '../thermal-printing/thermal-printing.module';
import { WasteModule } from '../waste/waste.module';
import { VoidReasonsController, VoidsController } from './voids.controller';
import { VoidsRepository } from './voids.repository';
import { VoidsService } from './voids.service';

/** Voiding orders and sent items (REST-115). */
@Module({
  imports: [
    DatabaseModule,
    AuthorizationModule,
    NotificationsModule,
    OrdersModule,
    ThermalPrintingModule,
    LossModule,
    WasteModule,
  ],
  controllers: [VoidsController, VoidReasonsController],
  providers: [VoidsService, VoidsRepository],
  exports: [VoidsService, VoidsRepository],
})
export class VoidsModule {}
