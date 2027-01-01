import { Module } from '@nestjs/common';

import { BillsModule } from '../bills/bills.module';
import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PhoneVerificationModule } from '../phone-verification/phone-verification.module';
import { GuestsController } from './guests/guests.controller';
import { GuestsRepository } from './guests/guests.repository';
import { GuestsService } from './guests/guests.service';
import { ReservationsController } from './reservations.controller';
import { ReservationsRepository } from './reservations.repository';
import { ReservationsService } from './reservations.service';
import { WalkInsController } from './walk-ins/walk-ins.controller';
import { WalkInsService } from './walk-ins/walk-ins.service';

@Module({
  imports: [
    DatabaseModule,
    AuthorizationModule,
    NotificationsModule,
    PhoneVerificationModule,
    BillsModule,
  ],
  controllers: [ReservationsController, GuestsController, WalkInsController],
  providers: [
    ReservationsService,
    ReservationsRepository,
    GuestsService,
    GuestsRepository,
    WalkInsService,
  ],
})
export class ReservationsModule {}
