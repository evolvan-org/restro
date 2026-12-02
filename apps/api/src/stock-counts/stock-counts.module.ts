import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { LossModule } from '../loss/loss.module';
import { StockModule } from '../stock/stock.module';
import { StockCountsController } from './stock-counts.controller';
import { StockCountsRepository } from './stock-counts.repository';
import { StockCountsService } from './stock-counts.service';

/** Physical stock counts (REST-94): open, fill in, submit for analysis, apply to stock. */
@Module({
  imports: [DatabaseModule, AuthorizationModule, StockModule, LossModule],
  controllers: [StockCountsController],
  providers: [StockCountsService, StockCountsRepository],
  exports: [StockCountsRepository],
})
export class StockCountsModule {}
