import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type OwnerWhatsApp,
  ownerWhatsAppSchema,
  type SendOwnerWhatsAppCodeRequest,
  type UpdateOwnerWhatsAppRequest,
  type VerifyOwnerWhatsAppCodeRequest,
  WA_CODE_LENGTH,
  WA_CODE_MAX_ATTEMPTS,
  WA_CODE_RESEND_SECONDS,
  WA_CODE_TTL_MINUTES,
} from '@rms/api-contract';

import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import type { Env } from '../../config/env.validation';
import { isPhoneVerificationDisabled } from '../../phone-verification/phone-verification.service';
import { WhatsAppService } from '../../whatsapp/whatsapp.service';
import { WA_TEMPLATE, WhatsAppDeliveryError } from '../../whatsapp/whatsapp.types';
import { OwnerWhatsAppRepository, type OwnerWhatsAppUser } from './owner-whatsapp.repository';

const SENDS_PER_HOUR = 5;

@Injectable()
export class OwnerWhatsAppService {
  private readonly logger = new Logger(OwnerWhatsAppService.name);

  constructor(
    private readonly repository: OwnerWhatsAppRepository,
    private readonly whatsApp: WhatsAppService,
    private readonly rateLimit: RateLimitService,
    private readonly config: ConfigService<Env, false>,
  ) {}

  async get(userId: string): Promise<OwnerWhatsApp> {
    const user = await this.requireUser(userId);
    return this.toResponse(user);
  }

  async sendCode(userId: string, input: SendOwnerWhatsAppCodeRequest): Promise<OwnerWhatsApp> {
    const user = await this.requireUser(userId);
    // Switched off (local/staging): save the number as verified without sending a code.
    if (isPhoneVerificationDisabled(this.config)) {
      await this.repository.setVerifiedNumber(userId, input.phone);
      return this.get(userId);
    }
    const now = new Date();

    const pending = await this.repository.latestPending(userId);
    if (pending) {
      const waitMs = pending.createdAt.getTime() + WA_CODE_RESEND_SECONDS * 1000 - now.getTime();
      if (waitMs > 0) {
        throw new HttpException(
          `Wait ${Math.ceil(waitMs / 1000)} seconds before asking for another code.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
    await this.rateLimit.consume('WA_CODE_SEND_HOUR', userId, SENDS_PER_HOUR, 60 * 60 * 1000);

    const id = randomUUID();
    const code = randomInt(0, 10 ** WA_CODE_LENGTH)
      .toString()
      .padStart(WA_CODE_LENGTH, '0');
    await this.repository.createVerification({
      id,
      userId,
      phone: input.phone,
      codeHash: this.hash(id, code),
      expiresAt: new Date(now.getTime() + WA_CODE_TTL_MINUTES * 60 * 1000),
      attemptsLeft: WA_CODE_MAX_ATTEMPTS,
    });

    let metaMessageId: string;
    try {
      metaMessageId = await this.whatsApp.sendVerificationCode({
        toPhone: input.phone,
        code,
        idempotencyKey: id,
      });
    } catch (error) {
      await this.repository.deleteVerification(id);
      throw this.toSendError(error);
    }

    await this.repository.recordSent({
      verificationId: id,
      restaurantId: user.restaurantId,
      toPhone: input.phone,
      metaMessageId,
      templateName: WA_TEMPLATE.VERIFY_CODE,
    });
    return this.toResponse(user);
  }

  async verifyCode(userId: string, input: VerifyOwnerWhatsAppCodeRequest): Promise<OwnerWhatsApp> {
    await this.requireUser(userId);
    const pending = await this.repository.latestPending(userId);
    if (!pending || !(await this.repository.claimAttempt(pending.id, new Date()))) {
      throw new BadRequestException(
        'This code has expired or was entered wrong too many times. Send a new code.',
      );
    }

    if (!this.matches(pending.codeHash, this.hash(pending.id, input.code))) {
      const left = pending.attemptsLeft - 1;
      throw new BadRequestException(
        left > 0
          ? `That code doesn't match. ${left} ${left === 1 ? 'try' : 'tries'} left.`
          : "That code doesn't match. Send a new code to try again.",
      );
    }

    await this.repository.markVerified({
      userId,
      verificationId: pending.id,
      phone: pending.phone,
    });
    return this.get(userId);
  }

  async update(userId: string, input: UpdateOwnerWhatsAppRequest): Promise<OwnerWhatsApp> {
    const user = await this.requireUser(userId);
    if (input.optIn && !user.waPhoneVerifiedAt) {
      throw new BadRequestException('Verify your WhatsApp number first.');
    }
    await this.repository.setOptIn(userId, input.optIn);
    return this.get(userId);
  }

  async remove(userId: string): Promise<OwnerWhatsApp> {
    await this.requireUser(userId);
    await this.repository.removeNumber(userId);
    return this.get(userId);
  }

  private async toResponse(user: OwnerWhatsAppUser): Promise<OwnerWhatsApp> {
    const pending = await this.repository.latestPending(user.id);
    const now = Date.now();
    return ownerWhatsAppSchema.parse({
      phone: user.waPhoneVerifiedAt ? user.waPhone : null,
      verifiedAt: user.waPhoneVerifiedAt?.toISOString() ?? null,
      optIn: user.waOptIn,
      pending: pending
        ? {
            phone: pending.phone,
            expiresAt: pending.expiresAt.toISOString(),
            resendAvailableAt: new Date(
              pending.createdAt.getTime() + WA_CODE_RESEND_SECONDS * 1000,
            ).toISOString(),
            attemptsLeft: pending.attemptsLeft,
            expired: pending.attemptsLeft <= 0 || pending.expiresAt.getTime() <= now,
            delivery: await this.repository.deliveryStatus(pending.metaMessageId),
          }
        : null,
    });
  }

  private toSendError(error: unknown): HttpException {
    if (!(error instanceof WhatsAppDeliveryError)) throw error;
    this.logger.warn('WhatsApp verification code not sent', {
      waCode: error.code,
      waError: error.metaError,
    });
    switch (error.metaError) {
      case 'NOT_CONFIGURED':
        return new ServiceUnavailableException("WhatsApp isn't set up on this server yet.");
      case '131030':
        return new BadRequestException(
          "This number isn't on the WhatsApp test number's allowed list. Add it in Meta's API Setup, or use another number.",
        );
      case '132001':
        return new ServiceUnavailableException(
          "The verification message isn't approved by WhatsApp yet. Try again later.",
        );
      default:
        return new BadGatewayException(
          "We couldn't send a code to this number on WhatsApp. Check the number and try again.",
        );
    }
  }

  private hash(verificationId: string, code: string): string {
    return createHmac('sha256', this.config.get<string>('JWT_SECRET') ?? '')
      .update(`${verificationId}:${code}`)
      .digest('hex');
  }

  private matches(expected: string, actual: string): boolean {
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(actual, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private async requireUser(userId: string): Promise<OwnerWhatsAppUser> {
    const user = await this.repository.findUser(userId);
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('User account is not active');
    }
    return user;
  }
}
