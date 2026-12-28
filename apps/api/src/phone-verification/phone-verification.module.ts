import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DatabaseModule } from '../common/database/database.module';
import { RateLimitModule } from '../common/rate-limit/rate-limit.module';
import type { Env } from '../config/env.validation';
import { PhoneVerificationController } from './phone-verification.controller';
import { PhoneVerificationRepository } from './phone-verification.repository';
import { PhoneVerificationService } from './phone-verification.service';
import { FakeOtpSender } from './sender/fake-otp.sender';
import { OTP_SENDER, type OtpSender } from './sender/otp-sender';
import { TwilioOtpSender } from './sender/twilio-otp.sender';

/**
 * REST-116: one-time codes that prove a phone number before a form saves it. Codes go out by SMS
 * through Twilio (REST-179); `SMS_PROVIDER=fake` sends nothing.
 */
@Module({
  imports: [DatabaseModule, RateLimitModule],
  controllers: [PhoneVerificationController],
  providers: [
    FakeOtpSender,
    TwilioOtpSender,
    {
      provide: OTP_SENDER,
      useFactory: (
        config: ConfigService<Env, false>,
        fake: FakeOtpSender,
        twilio: TwilioOtpSender,
      ): OtpSender => (config.get<string>('SMS_PROVIDER') === 'twilio' ? twilio : fake),
      inject: [ConfigService, FakeOtpSender, TwilioOtpSender],
    },
    PhoneVerificationRepository,
    PhoneVerificationService,
  ],
  exports: [PhoneVerificationService, OTP_SENDER],
})
export class PhoneVerificationModule {}
