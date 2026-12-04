import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StockModule } from '../stock/stock.module';
import { ThermalPrintingModule } from '../thermal-printing/thermal-printing.module';
import { KotsController } from './kots.controller';
import { OrderItemsService } from './order-items.service';
import { OrdersController } from './orders.controller';
import { OrdersRepository } from './orders.repository';
import { OrdersService } from './orders.service';

@Module({
  imports: [
    DatabaseModule,
    AuthorizationModule,
    NotificationsModule,
    ThermalPrintingModule,
    StockModule,
  ],
  controllers: [OrdersController, KotsController],
  providers: [OrdersService, OrdersRepository, OrderItemsService],
  exports: [OrdersService, OrdersRepository],
})
export class OrdersModule {}
