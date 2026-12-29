import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AuthorizationModule } from '../common/auth/authorization.module';
import { configureTestTerms } from '../common/billing/billing-terms';
import { DatabaseModule } from '../common/database/database.module';
import { EmailModule } from '../email/email.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FakePlatformPaymentGateway } from './fake-platform-payment.gateway';
import { InvoicesController } from './invoices.controller';
import { InvoicesRepository } from './invoices.repository';
import { InvoicesService } from './invoices.service';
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
import { DEFAULT_TRIAL_PERIOD_MS, parseTrialPeriod, TRIAL_PERIOD_MS } from './trial-period';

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

/** What a restaurant pays Restro: its plan, invoices, checkout, changes and reminders. */
@Module({
  imports: [
    DatabaseModule,
    AuthorizationModule,
    EntitlementsModule,
    EmailModule,
    NotificationsModule,
  ],
  controllers: [SubscriptionsController, InvoicesController, PlatformWebhookController],
  providers: [
    SubscriptionsService,
    SubscriptionsRepository,
    InvoicesService,
    InvoicesRepository,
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
  exports: [SubscriptionsService],
})
export class SubscriptionsModule {
  constructor(config: ConfigService) {
    const period = (key: string): number | null => parseTrialPeriod(config.get<string>(key) ?? '');
    configureTestTerms({
      monthMs: period('BILLING_MONTH'),
      dueMs: period('INVOICE_DUE_PERIOD'),
      shortTrial: period('TRIAL_PERIOD') !== null,
    });
  }
}
