import { Module } from '@nestjs/common';

import { BillsModule } from '../bills/bills.module';
import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { DayClosingModule } from '../day-closing/day-closing.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { ThermalPrintConnectorController } from './thermal-print-connector.controller';
import { ThermalPrintConnectorService } from './thermal-print-connector.service';
import { ThermalPrintingController } from './thermal-printing.controller';
import { ThermalPrintingRepository } from './thermal-printing.repository';
import { ThermalPrintingService } from './thermal-printing.service';

@Module({
  imports: [AuthorizationModule, BillsModule, DatabaseModule, DayClosingModule, EntitlementsModule],
  controllers: [ThermalPrintingController, ThermalPrintConnectorController],
  exports: [ThermalPrintingService],
  providers: [ThermalPrintingService, ThermalPrintingRepository, ThermalPrintConnectorService],
})
export class ThermalPrintingModule {}
