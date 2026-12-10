import { Module } from '@nestjs/common';

import { DatabaseModule } from '../common/database/database.module';
import { RateLimitModule } from '../common/rate-limit/rate-limit.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { PhoneVerificationController } from './phone-verification.controller';
import { PhoneVerificationRepository } from './phone-verification.repository';
import { PhoneVerificationService } from './phone-verification.service';
import { OTP_SENDER } from './sender/otp-sender';
import { WhatsAppOtpSender } from './sender/whatsapp-otp.sender';

/**
 * REST-116: one-time codes on WhatsApp that prove a phone number before a form saves it. Codes go
 * out through REST-119's WhatsApp module (`restro_verify_code`, Restro's platform number).
 */
@Module({
  imports: [DatabaseModule, RateLimitModule, WhatsAppModule],
  controllers: [PhoneVerificationController],
  providers: [
    WhatsAppOtpSender,
    { provide: OTP_SENDER, useExisting: WhatsAppOtpSender },
    PhoneVerificationRepository,
    PhoneVerificationService,
  ],
  exports: [PhoneVerificationService],
})
export class PhoneVerificationModule {}
