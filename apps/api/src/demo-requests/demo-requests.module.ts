import { Module } from '@nestjs/common';

import { DatabaseModule } from '../common/database/database.module';
import { RateLimitModule } from '../common/rate-limit/rate-limit.module';
import { EmailModule } from '../email/email.module';
import { DemoRequestsController } from './demo-requests.controller';
import { DemoRequestsRepository } from './demo-requests.repository';
import { DemoRequestsService } from './demo-requests.service';

/** REST-129: public "Book a demo" lead capture. */
@Module({
  imports: [DatabaseModule, RateLimitModule, EmailModule],
  controllers: [DemoRequestsController],
  providers: [DemoRequestsRepository, DemoRequestsService],
})
export class DemoRequestsModule {}
