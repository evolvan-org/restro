import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OTP_TTL_MINUTES } from '@rms/api-contract';
import { z } from 'zod';

import { errorDiagnostics } from '../../common/logging/error-diagnostics';
import type { Env } from '../../config/env.validation';
import {
  OtpDeliveryUnavailableError,
  OtpRecipientRejectedError,
  type OtpSender,
} from './otp-sender';

const TWILIO_API_URL = 'https://api.twilio.com/2010-04-01';
const REQUEST_TIMEOUT_MS = 5_000;

const INVALID_NUMBER = "We can't text this number. Check it or use another mobile number.";

/** Twilio error codes the user can fix with another number: https://www.twilio.com/docs/api/errors */
const RECIPIENT_ERRORS: Record<number, string> = {
  21211: INVALID_NUMBER,
  21614: INVALID_NUMBER,
  21610: 'This number has blocked our texts. Use another number.',
};

const twilioErrorSchema = z.object({ code: z.number() });

type TwilioConfig = {
  accountSid: string;
  apiKeySid: string;
  apiKeySecret: string;
  messagingServiceSid: string;
};

/**
 * Sends codes by SMS through Twilio's Messages API (REST-179). A failed request is never retried:
 * Twilio has no idempotency key, so the guest could get two texts.
 */
@Injectable()
export class TwilioOtpSender implements OtpSender {
  readonly name = 'twilio';
  private readonly logger = new Logger(TwilioOtpSender.name);
  private readonly twilio: TwilioConfig | null;

  constructor(config: ConfigService<Env, false>) {
    const accountSid = config.get<string>('TWILIO_ACCOUNT_SID');
    const apiKeySid = config.get<string>('TWILIO_API_KEY_SID');
    const apiKeySecret = config.get<string>('TWILIO_API_KEY_SECRET');
    const messagingServiceSid = config.get<string>('TWILIO_MESSAGING_SERVICE_SID');
    this.twilio =
      accountSid && apiKeySid && apiKeySecret && messagingServiceSid
        ? { accountSid, apiKeySid, apiKeySecret, messagingServiceSid }
        : null;
    if (!this.twilio && config.get<string>('SMS_PROVIDER') === 'twilio') {
      this.logger.error(
        'SMS_PROVIDER=twilio but a TWILIO_* value is missing: no verification code can be sent',
      );
    }
  }

  isAvailable(): boolean {
    return this.twilio !== null;
  }

  async send(message: { to: string; code: string; idempotencyKey: string }): Promise<void> {
    if (!this.twilio) throw new OtpDeliveryUnavailableError('Twilio is not configured');
    const { accountSid, apiKeySid, apiKeySecret, messagingServiceSid } = this.twilio;

    let response: Response;
    try {
      response = await fetch(`${TWILIO_API_URL}/Accounts/${accountSid}/Messages.json`, {
        method: 'POST',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          accept: 'application/json',
          authorization: `Basic ${Buffer.from(`${apiKeySid}:${apiKeySecret}`).toString('base64')}`,
        },
        body: new URLSearchParams({
          To: message.to,
          MessagingServiceSid: messagingServiceSid,
          ValidityPeriod: String(OTP_TTL_MINUTES * 60),
          Body: `${message.code} is your Restro code to confirm your phone number. It is valid for ${OTP_TTL_MINUTES} minutes.`,
        }),
      });
    } catch (error) {
      this.logger.error('Twilio request failed', errorDiagnostics(error));
      throw new OtpDeliveryUnavailableError('Twilio request failed', { cause: error });
    }
    if (response.ok) return;

    const code = await readErrorCode(response);
    // Never log the phone, the code or the credentials.
    this.logger.warn('Twilio did not accept a phone OTP', {
      challengeId: message.idempotencyKey,
      status: response.status,
      twilioCode: code,
    });
    const userMessage = code === undefined ? undefined : RECIPIENT_ERRORS[code];
    if (userMessage) throw new OtpRecipientRejectedError(`Twilio ${code}`, userMessage);
    // Region off (21408), trial account (21608), rate limit (20429), auth or outage.
    throw new OtpDeliveryUnavailableError(`Twilio ${code ?? response.status}`);
  }
}

/** Undefined when the body isn't Twilio's JSON error; the caller treats that as an outage. */
async function readErrorCode(response: Response): Promise<number | undefined> {
  const body: unknown = await response.json().catch(() => undefined);
  const parsed = twilioErrorSchema.safeParse(body);
  return parsed.success ? parsed.data.code : undefined;
}
