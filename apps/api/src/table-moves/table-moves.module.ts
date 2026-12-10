import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TableMovesController } from './table-moves.controller';
import { TableMovesRepository } from './table-moves.repository';
import { TableMovesService } from './table-moves.service';

/** REST-118: move a guest party (booked or seated, with order and QR session) to another table. */
@Module({
  imports: [DatabaseModule, AuthorizationModule, NotificationsModule],
  controllers: [TableMovesController],
  providers: [TableMovesService, TableMovesRepository],
})
export class TableMovesModule {}
