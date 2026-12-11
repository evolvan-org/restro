import { Module } from '@nestjs/common';

import { BillsModule } from '../bills/bills.module';
import { AuthorizationModule } from '../common/auth/authorization.module';
import { DatabaseModule } from '../common/database/database.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { QrGuestRepository } from '../qr-ordering/qr-guest.repository';
import { PaymentGatewayRepository } from './payment-gateway.repository';
import { RazorpayBillsController } from './razorpay-bills.controller';
import { RazorpayPaymentsService } from './razorpay-payments.service';
import { RazorpaySettingsController } from './razorpay-settings.controller';
import { RazorpaySettingsRepository } from './razorpay-settings.repository';
import { RazorpaySettingsService } from './razorpay-settings.service';
import { RazorpayWebhookController } from './razorpay-webhook.controller';

/** REST-121: Razorpay online payments (guest checkout, staff links, webhook). */
@Module({
  imports: [DatabaseModule, AuthorizationModule, NotificationsModule, BillsModule],
  controllers: [RazorpayBillsController, RazorpaySettingsController, RazorpayWebhookController],
  providers: [
    RazorpaySettingsRepository,
    RazorpaySettingsService,
    PaymentGatewayRepository,
    QrGuestRepository,
    RazorpayPaymentsService,
  ],
  exports: [RazorpayPaymentsService],
})
export class PaymentsModule {}
