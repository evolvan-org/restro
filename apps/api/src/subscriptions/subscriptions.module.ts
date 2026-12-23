import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { EmailModule } from '../email/email.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FakePlatformPaymentGateway } from './fake-platform-payment.gateway';
import { MandatesRepository } from './mandates.repository';
import { MandatesService } from './mandates.service';
import { PlanMessagesService } from './plan-messages.service';
import { PLATFORM_PAYMENT_GATEWAY, type PlatformPaymentGateway } from './platform-payment.gateway';
import { PlatformWebhookController } from './platform-webhook.controller';
import { RazorpayPlatformPaymentGateway } from './razorpay-platform-payment.gateway';
import { SubscriptionCustomersService } from './subscription-customers.service';
import { SubscriptionPaymentReconcilerService } from './subscription-payment-reconciler.service';
import { SubscriptionReminderService } from './subscription-reminder.service';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsRepository } from './subscriptions.repository';
import { SubscriptionsService } from './subscriptions.service';

function createGateway(config: ConfigService): PlatformPaymentGateway | null {
  const keyId = config.get<string>('RAZORPAY_PLATFORM_KEY_ID');
  const keySecret = config.get<string>('RAZORPAY_PLATFORM_KEY_SECRET');
  const webhookSecret = config.get<string>('RAZORPAY_PLATFORM_WEBHOOK_SECRET');
  if (config.get('RAZORPAY_PROVIDER') === 'razorpay' && keyId && keySecret && webhookSecret) {
    return new RazorpayPlatformPaymentGateway(keyId, keySecret, webhookSecret);
  }
  // Never the fake one in production: any owner could activate a plan without paying.
  return config.get<string>('NODE_ENV') === 'production' ? null : new FakePlatformPaymentGateway();
}

/** What a restaurant pays Restro: its plan, checkout, scheduled changes and reminders. */ import {
  DEFAULT_TRIAL_PERIOD_MS,
  parseTrialPeriod,
  TRIAL_PERIOD_MS,
} from './trial-period';

@Module({
  imports: [
    DatabaseModule,
    AuthorizationModule,
    EntitlementsModule,
    EmailModule,
    NotificationsModule,
  ],
  controllers: [SubscriptionsController, PlatformWebhookController],
  providers: [
    SubscriptionsService,
    SubscriptionsRepository,
    MandatesService,
    MandatesRepository,
    PlanMessagesService,
    {
      provide: TRIAL_PERIOD_MS,
      inject: [ConfigService],
      useFactory: (config: ConfigService): number =>
        parseTrialPeriod(config.get<string>('TRIAL_PERIOD') ?? '') ?? DEFAULT_TRIAL_PERIOD_MS,
    },
    SubscriptionCustomersService,
    SubscriptionReminderService,
    SubscriptionPaymentReconcilerService,
    {
      provide: PLATFORM_PAYMENT_GATEWAY,
      useFactory: createGateway,
      inject: [ConfigService],
    },
  ],
  exports: [SubscriptionsService, SubscriptionCustomersService],
})
export class SubscriptionsModule {}
