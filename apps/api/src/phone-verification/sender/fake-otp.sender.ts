import { Injectable, Logger } from '@nestjs/common';

import type { OtpSender } from './otp-sender';

/** The code every challenge accepts while `SMS_PROVIDER=fake` (dev, CI, PR previews). */
export const FAKE_OTP_CODE = '123456';

/** Sends nothing: the code is fixed, so flows can finish without a phone. */
@Injectable()
export class FakeOtpSender implements OtpSender {
  readonly name = 'fake';
  readonly fixedCode = FAKE_OTP_CODE;
  private readonly logger = new Logger(FakeOtpSender.name);

  isAvailable(): boolean {
    return true;
  }

  send(message: { to: string; code: string; idempotencyKey: string }): Promise<void> {
    this.logger.log(`[FAKE] SMS code for challenge ${message.idempotencyKey} not sent`);
    return Promise.resolve();
  }
}
