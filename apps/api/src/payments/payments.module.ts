import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { BillsModule } from '../bills/bills.module';
import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { QrGuestRepository } from '../qr-ordering/qr-guest.repository';
import { FakeRazorpayGateway } from './fake-razorpay.gateway';
import { PaymentGatewayRepository } from './payment-gateway.repository';
import { RAZORPAY_GATEWAY, type RazorpayGateway } from './razorpay.gateway';
import { RazorpayBillsController } from './razorpay-bills.controller';
import { RazorpayHttpGateway } from './razorpay-http.gateway';
import { RazorpayPaymentsService } from './razorpay-payments.service';
import { RazorpayWebhookController } from './razorpay-webhook.controller';

/** REST-121: Razorpay online payments (guest checkout, staff links, webhook). */
@Module({
  imports: [DatabaseModule, AuthorizationModule, NotificationsModule, BillsModule],
  controllers: [RazorpayBillsController, RazorpayWebhookController],
  providers: [
    {
      provide: RAZORPAY_GATEWAY,
      inject: [ConfigService],
      useFactory: (config: ConfigService): RazorpayGateway =>
        config.get<string>('RAZORPAY_PROVIDER') === 'razorpay'
          ? new RazorpayHttpGateway(
              config.getOrThrow<string>('RAZORPAY_KEY_ID'),
              config.getOrThrow<string>('RAZORPAY_KEY_SECRET'),
              config.getOrThrow<string>('RAZORPAY_WEBHOOK_SECRET'),
            )
          : new FakeRazorpayGateway(),
    },
    PaymentGatewayRepository,
    QrGuestRepository,
    RazorpayPaymentsService,
  ],
  exports: [RazorpayPaymentsService],
})
export class PaymentsModule {}
