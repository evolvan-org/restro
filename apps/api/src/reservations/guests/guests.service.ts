import { Injectable } from '@nestjs/common';
import type {
  GuestLookupQuery,
  GuestLookupResponse,
  SendPhoneOtpRequest,
  SendPhoneOtpResponse,
  VerifyPhoneOtpRequest,
  VerifyPhoneOtpResponse,
} from '@rms/api-contract';

import type { Actor } from '../../common/auth/authenticated-request';
import { PhoneVerificationService } from '../../phone-verification/phone-verification.service';
import { guestIntakeOtpScope } from './guest-phone';
import { toGuest } from './guests.mapper';
import { GuestsRepository } from './guests.repository';

@Injectable()
export class GuestsService {
  constructor(
    private readonly repository: GuestsRepository,
    private readonly phoneVerification: PhoneVerificationService,
  ) {}

  async lookup(actor: Actor, query: GuestLookupQuery): Promise<GuestLookupResponse> {
    const guest = await this.repository.findByPhone(actor.restaurantId, query.phoneNumber);
    return guest ? toGuest(guest) : null;
  }

  /** Staff sends a WhatsApp code to the guest; the guest reads it out and staff enters it (REST-116). */
  sendPhoneOtp(
    actor: Actor,
    input: SendPhoneOtpRequest,
    ip: string,
  ): Promise<SendPhoneOtpResponse> {
    return this.phoneVerification.send(guestIntakeOtpScope(actor.restaurantId), input.phone, {
      ip,
      actorId: actor.userId,
    });
  }

  verifyPhoneOtp(
    actor: Actor,
    input: VerifyPhoneOtpRequest,
    ip: string,
  ): Promise<VerifyPhoneOtpResponse> {
    return this.phoneVerification.verify(guestIntakeOtpScope(actor.restaurantId), input, ip);
  }
}
