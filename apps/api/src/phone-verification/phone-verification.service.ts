import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';

import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  API_ERROR_CODES,
  OTP_CODE_LENGTH,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_TTL_MINUTES,
  PHONE_VERIFICATION_TTL_MINUTES,
  type PhoneVerificationConfig,
  type SendPhoneOtpResponse,
  type VerifyPhoneOtpRequest,
  type VerifyPhoneOtpResponse,
} from '@rms/api-contract';
import { type Prisma } from '@rms/db';

import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { RateLimitService } from '../common/rate-limit/rate-limit.service';
import { type OtpScope, PhoneVerificationRepository } from './phone-verification.repository';
import {
  OTP_SENDER,
  OtpDeliveryUnavailableError,
  OtpRecipientRejectedError,
  type OtpSender,
} from './sender/otp-sender';

export type { OtpScope } from './phone-verification.repository';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Codes per number per hour, across every purpose and restaurant (message-bombing guard). */
export const OTP_SENDS_PER_PHONE_HOUR = 5;
/** Sign-up codes per client IP per hour (abuse guard on the public endpoint). */
export const OTP_SENDS_PER_IP_HOUR = 20;
/** QR guest codes per client IP per hour: a restaurant's guests share its Wi-Fi. */
export const OTP_QR_SENDS_PER_IP_HOUR = 60;
/** Codes one staff member can send per hour (a busy host stand books many guests). */
export const OTP_SENDS_PER_ACTOR_HOUR = 120;
/** QR guest codes per restaurant per hour; staff sends don't count, so an attack can't block them. */
export const OTP_QR_SENDS_PER_RESTAURANT_HOUR = 200;
/** Sign-up code checks per client IP per 10 minutes, on top of the per-code attempt limit. */
export const OTP_VERIFIES_PER_IP_WINDOW = 30;
/** The same for codes checked at a restaurant, where staff and guests share one IP. */
export const OTP_RESTAURANT_VERIFIES_PER_IP_WINDOW = 120;

/** Who is asking: signed-in staff are limited by `actorId`, everyone else by `ip`. */
export type OtpRequester = { ip: string; actorId?: string };

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function invalidCode(message: string): BadRequestException {
  return new BadRequestException({
    message,
    error: 'Bad Request',
    code: API_ERROR_CODES.PHONE_OTP_INVALID,
  });
}

/**
 * One-time codes for phone numbers, delivered by SMS (REST-116, REST-179). `send` sends a 6-digit
 * code, `verify` swaps the right code for a short-lived single-use proof, and the form that needs
 * the verified number calls `consumeIn` inside its own transaction. Codes are stored as HMACs,
 * proofs as SHA-256 hashes.
 */
@Injectable()
export class PhoneVerificationService {
  private readonly logger = new Logger(PhoneVerificationService.name);
  private sendCounter = 0;
  /** PHONE_VERIFICATION_DISABLED=true: every phone counts as verified without a code. */
  readonly disabled: boolean;

  constructor(
    private readonly repository: PhoneVerificationRepository,
    private readonly rateLimit: RateLimitService,
    private readonly config: ConfigService,
    @Inject(OTP_SENDER) private readonly sender: OtpSender,
  ) {
    this.disabled = isPhoneVerificationDisabled(config);
    if (this.disabled) {
      this.logger.warn(
        'PHONE_VERIFICATION_DISABLED=true: phone numbers are accepted without a code. ' +
          'Use this only on local or staging servers.',
      );
    }
  }

  /** What the web needs to know before showing a code step. */
  publicConfig(): PhoneVerificationConfig {
    return { required: !this.disabled };
  }

  async send(
    scope: OtpScope,
    phone: string,
    requester: OtpRequester,
  ): Promise<SendPhoneOtpResponse> {
    const now = new Date();
    const lastSentAt = await this.repository.latestSentAt(scope, phone);
    const cooldownEndsAt = lastSentAt
      ? lastSentAt.getTime() + OTP_RESEND_COOLDOWN_SECONDS * 1000
      : 0;
    if (cooldownEndsAt > now.getTime()) {
      const seconds = Math.ceil((cooldownEndsAt - now.getTime()) / 1000);
      throw new HttpException(
        `Wait ${seconds} second${seconds === 1 ? '' : 's'} before requesting another code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (requester.actorId) {
      await this.rateLimit.consume(
        'PHONE_OTP_SEND_ACTOR_HOUR',
        `user:${requester.actorId}`,
        OTP_SENDS_PER_ACTOR_HOUR,
        HOUR_MS,
      );
    } else {
      await this.rateLimit.consume(
        'PHONE_OTP_SEND_IP_HOUR',
        `ip:${requester.ip}`,
        scope.restaurantId ? OTP_QR_SENDS_PER_IP_HOUR : OTP_SENDS_PER_IP_HOUR,
        HOUR_MS,
      );
    }
    await this.rateLimit.consume(
      'PHONE_OTP_SEND_PHONE_HOUR',
      `phone:${phone}`,
      OTP_SENDS_PER_PHONE_HOUR,
      HOUR_MS,
    );
    // Last, so sends already refused above don't use up the restaurant's allowance.
    if (scope.restaurantId && !requester.actorId) {
      await this.rateLimit.consume(
        'PHONE_OTP_SEND_RESTAURANT_HOUR',
        `restaurant:${scope.restaurantId}`,
        OTP_QR_SENDS_PER_RESTAURANT_HOUR,
        HOUR_MS,
      );
    }

    if (!this.sender.isAvailable()) {
      this.logger.error('Phone OTP requested but SMS sending is not configured');
      throw deliveryUnavailable();
    }

    const id = randomUUID();
    const code =
      this.sender.fixedCode ??
      randomInt(0, 10 ** OTP_CODE_LENGTH)
        .toString()
        .padStart(OTP_CODE_LENGTH, '0');
    const expiresAt = new Date(now.getTime() + OTP_TTL_MINUTES * MINUTE_MS);
    await this.repository.create({
      id,
      scope,
      phone,
      codeHash: this.hashCode(id, code),
      expiresAt,
      now,
    });

    try {
      await this.sender.send({ to: phone, code, idempotencyKey: id });
    } catch (error) {
      await this.repository.delete(id).catch((cleanupError: unknown) => {
        this.logger.warn('Could not remove an undelivered OTP', errorDiagnostics(cleanupError));
      });
      if (error instanceof OtpRecipientRejectedError) {
        throw new BadRequestException({ message: [`phone: ${error.userMessage}`] });
      }
      if (error instanceof OtpDeliveryUnavailableError) throw deliveryUnavailable();
      throw error;
    }

    this.housekeeping(now);
    return {
      challengeId: id,
      phone,
      expiresAt: expiresAt.toISOString(),
      resendAvailableAt: new Date(now.getTime() + OTP_RESEND_COOLDOWN_SECONDS * 1000).toISOString(),
    };
  }

  async verify(
    scope: OtpScope,
    input: VerifyPhoneOtpRequest,
    ip: string,
  ): Promise<VerifyPhoneOtpResponse> {
    await this.rateLimit.consume(
      'PHONE_OTP_VERIFY_IP',
      `ip:${ip}`,
      scope.restaurantId ? OTP_RESTAURANT_VERIFIES_PER_IP_WINDOW : OTP_VERIFIES_PER_IP_WINDOW,
      10 * MINUTE_MS,
    );
    const challenge = await this.repository.find(scope, input.challengeId);
    const now = new Date();
    if (!challenge) throw invalidCode('This code has expired. Request a new one.');
    if (challenge.verifiedAt) throw invalidCode('This code was already used. Request a new one.');
    if (challenge.expiresAt <= now) throw invalidCode('This code has expired. Request a new one.');

    const attempts = await this.repository.recordAttempt(challenge.id, OTP_MAX_ATTEMPTS);
    if (attempts === null) throw tooManyAttempts();

    if (!this.codeMatches(challenge.id, input.code, challenge.codeHash)) {
      const left = OTP_MAX_ATTEMPTS - attempts;
      if (left <= 0) throw tooManyAttempts();
      throw invalidCode(`That code is wrong. ${left} attempt${left === 1 ? '' : 's'} left.`);
    }

    const verificationToken = randomBytes(32).toString('base64url');
    const proofExpiresAt = new Date(now.getTime() + PHONE_VERIFICATION_TTL_MINUTES * MINUTE_MS);
    const won = await this.repository.markVerified({
      id: challenge.id,
      tokenHash: sha256(verificationToken),
      verifiedAt: now,
      proofExpiresAt,
    });
    if (!won) throw invalidCode('This code was already used. Request a new one.');
    return { verificationToken, phone: challenge.phone, expiresAt: proofExpiresAt.toISOString() };
  }

  /**
   * Uses up the proof that `phone` was verified for `scope`, inside the caller's transaction (a
   * rollback restores it). Throws 400 PHONE_VERIFICATION_REQUIRED when it is missing or doesn't
   * fit; `field` names the request field in the error. Returns when the phone was verified.
   */
  async consumeIn(
    tx: Prisma.TransactionClient,
    scope: OtpScope,
    phone: string,
    token: string | undefined,
    field = 'phoneVerificationToken',
  ): Promise<Date> {
    // Switched off (local/staging): no proof needed, the phone counts as verified now.
    if (this.disabled) return new Date();
    const verifiedAt = token
      ? await this.repository.consumeIn(tx, {
          scope,
          phone,
          tokenHash: sha256(token),
          now: new Date(),
        })
      : null;
    if (!verifiedAt) throw verificationRequired(field);
    return verifiedAt;
  }

  private hashCode(challengeId: string, code: string): string {
    return createHmac('sha256', this.config.getOrThrow<string>('RATE_LIMIT_HASH_SECRET'))
      .update(`phone-otp:${challengeId}:${code}`)
      .digest('hex');
  }

  private codeMatches(challengeId: string, code: string, storedHash: string): boolean {
    const expected = Buffer.from(storedHash, 'hex');
    const actual = Buffer.from(this.hashCode(challengeId, code), 'hex');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  private housekeeping(now: Date): void {
    this.sendCounter += 1;
    if (this.sendCounter % 50 !== 0) return;
    // Background only: a failed cleanup must never fail a send.
    this.repository
      .deleteExpiredBefore(new Date(now.getTime() - 24 * HOUR_MS))
      .catch((error: unknown) => {
        this.logger.warn('Phone OTP cleanup failed', errorDiagnostics(error));
      });
  }
}

/** True when PHONE_VERIFICATION_DISABLED=true. Shared with the owner WhatsApp number check. */
export function isPhoneVerificationDisabled(config: Pick<ConfigService, 'get'>): boolean {
  return config.get<string>('PHONE_VERIFICATION_DISABLED') === 'true';
}

export function verificationRequired(field: string): BadRequestException {
  return new BadRequestException({
    message: [`${field}: Verify this phone number with the code we send to it by SMS.`],
    error: 'Bad Request',
    code: API_ERROR_CODES.PHONE_VERIFICATION_REQUIRED,
  });
}

function tooManyAttempts(): HttpException {
  return new HttpException(
    {
      message: 'Too many wrong codes. Request a new one.',
      error: 'Too Many Requests',
      code: API_ERROR_CODES.PHONE_OTP_INVALID,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

export function deliveryUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    message: "We couldn't send the code right now. Try again in a few minutes.",
    error: 'Service Unavailable',
    code: API_ERROR_CODES.OTP_DELIVERY_UNAVAILABLE,
  });
}
