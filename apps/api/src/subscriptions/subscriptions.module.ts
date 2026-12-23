import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { EmailModule } from '../email/email.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FakePlatformPaymentGateway } from './fake-platform-payment.gateway';
import { PLATFORM_PAYMENT_GATEWAY, type PlatformPaymentGateway } from './platform-payment.gateway';
import { SubscriptionReminderService } from './subscription-reminder.service';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsRepository } from './subscriptions.repository';
import { SubscriptionsService } from './subscriptions.service';

/** What a restaurant pays Restro: its plan, checkout, scheduled changes and reminders. */
@Module({
  imports: [
    DatabaseModule,
    AuthorizationModule,
    EntitlementsModule,
    EmailModule,
    NotificationsModule,
  ],
  controllers: [SubscriptionsController],
  providers: [
    SubscriptionsService,
    SubscriptionsRepository,
    SubscriptionReminderService,
    {
      // REST-172 returns the Razorpay gateway here. Until then production has none: the fake one
      // would let any owner activate a plan without paying.
      provide: PLATFORM_PAYMENT_GATEWAY,
      useFactory: (config: ConfigService): PlatformPaymentGateway | null =>
        config.get<string>('NODE_ENV') === 'production' ? null : new FakePlatformPaymentGateway(),
      inject: [ConfigService],
    },
  ],
  exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
