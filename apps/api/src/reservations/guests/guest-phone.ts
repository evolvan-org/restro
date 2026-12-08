import { normalizePhone } from '@rms/shared';

import { type OtpScope } from '../../phone-verification/phone-verification.service';

/** Phone proofs for reservations and walk-ins are scoped to the restaurant taking the booking. */
export function guestIntakeOtpScope(restaurantId: string): OtpScope {
  return { purpose: 'GUEST_INTAKE', restaurantId };
}

/**
 * True when an edit really changes the guest's number. Numbers saved before E.164 normalization
 * compare by their normalized form, so re-saving one only fixes its spelling and needs no code.
 */
export function isPhoneChange(current: string, next: string): boolean {
  return (normalizePhone(current) ?? current) !== next;
}
