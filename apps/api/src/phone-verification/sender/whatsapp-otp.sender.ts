import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../../config/env.validation';
import { WhatsAppService } from '../../whatsapp/whatsapp.service';
import { WhatsAppDeliveryError } from '../../whatsapp/whatsapp.types';
import {
  OtpDeliveryUnavailableError,
  OtpRecipientRejectedError,
  type OtpSender,
} from './otp-sender';

/** The code every challenge accepts while `WA_PROVIDER=fake` (dev, CI, PR previews). */
export const FAKE_OTP_CODE = '123456';

/**
 * Meta error codes the user can fix with another number:
 * https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
 */
const RECIPIENT_ERRORS: Record<string, string> = {
  // Test numbers only message the numbers allowed in Meta's API Setup.
  '131030': "This number can't get WhatsApp messages from us yet. Use another number.",
  '131026': "We couldn't reach this number on WhatsApp. Check that it uses WhatsApp.",
  '131021': "We couldn't send a code to this number on WhatsApp. Use another number.",
};

/**
 * Sends codes with REST-119's `restro_verify_code` authentication template from Restro's platform
 * number (`WhatsAppService.sendVerificationCode`). In fake mode nothing leaves the server and the
 * code is fixed.
 */
@Injectable()
export class WhatsAppOtpSender implements OtpSender {
  readonly name = 'whatsapp';
  readonly fixedCode?: string;
  private readonly logger = new Logger(WhatsAppOtpSender.name);
  private readonly fake: boolean;

  constructor(
    private readonly whatsApp: WhatsAppService,
    private readonly config: ConfigService<Env, false>,
  ) {
    this.fake = (this.config.get<string>('WA_PROVIDER') ?? 'fake') === 'fake';
    this.fixedCode = this.fake ? FAKE_OTP_CODE : undefined;
  }

  isAvailable(): boolean {
    return (
      this.fake ||
      Boolean(
        this.config.get<string>('WA_PLATFORM_PHONE_NUMBER_ID') &&
        this.config.get<string>('WA_PLATFORM_ACCESS_TOKEN'),
      )
    );
  }

  async send(message: { to: string; code: string; idempotencyKey: string }): Promise<void> {
    try {
      await this.whatsApp.sendVerificationCode({
        toPhone: message.to,
        code: message.code,
        idempotencyKey: message.idempotencyKey,
      });
    } catch (error) {
      if (!(error instanceof WhatsAppDeliveryError)) {
        throw new OtpDeliveryUnavailableError('WhatsApp send failed', { cause: error });
      }
      this.logger.warn('WhatsApp phone OTP not sent', {
        waCode: error.code,
        waError: error.metaError,
      });
      const userMessage = error.metaError ? RECIPIENT_ERRORS[error.metaError] : undefined;
      if (userMessage) {
        throw new OtpRecipientRejectedError(`Meta ${error.metaError}`, userMessage, {
          cause: error,
        });
      }
      // NOT_CONFIGURED, 132001 (template not approved), auth or outage.
      throw new OtpDeliveryUnavailableError(`Meta ${error.metaError ?? error.code ?? 'error'}`, {
        cause: error,
      });
    }
  }
}
