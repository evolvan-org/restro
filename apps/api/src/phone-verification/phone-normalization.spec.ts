import {
  e164PhoneSchema,
  optionalE164PhoneSchema,
  qrJoinRequestSchema,
  sendPhoneOtpRequestSchema,
  updateQrSettingsRequestSchema,
} from '@rms/api-contract';
import { formatPhone, maskPhone, normalizePhone, splitPhone } from '@rms/shared';

describe('normalizePhone (REST-116)', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['098765-43210', '+919876543210'],
    ['(98765) 43210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['0091 9876543210', '+919876543210'],
    ['+44 7911 123456', '+447911123456'],
    ['+1 (415) 555-2671', '+14155552671'],
    ['+971 50 123 4567', '+971501234567'],
    // Unlisted country: only the E.164 length rule applies.
    ['+34 612 345 678', '+34612345678'],
  ])('reads %s as %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each([
    ['', 'empty'],
    ['12345', 'too short'],
    ['5876543210', 'Indian numbers start 6–9'],
    ['98765432101', 'one digit too many for India'],
    ['+91 98765', 'too short for India'],
    ['+44 791112', 'too short for the UK'],
    ['98765abc10', 'letters'],
    ['+1234567890123456', 'longer than E.164 allows'],
  ])('rejects %s (%s)', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it('honours another default country code', () => {
    expect(normalizePhone('7911 123456', '44')).toBe('+447911123456');
  });

  it('splits, formats and masks for display', () => {
    expect(splitPhone('+919876543210')).toEqual({ dialCode: '91', national: '9876543210' });
    expect(splitPhone('+34612345678')).toEqual({ dialCode: '', national: '+34612345678' });
    expect(formatPhone('+919876543210')).toBe('+91 98765 43210');
    expect(maskPhone('+919876543210')).toBe('+91 •••••••210');
  });
});

describe('contract phone schemas', () => {
  it('normalizes or explains', () => {
    expect(e164PhoneSchema.parse(' 98765 43210 ')).toBe('+919876543210');
    const bad = e164PhoneSchema.safeParse('12345');
    expect(bad.success || bad.error.issues[0]?.message).toBe('Enter a valid phone number');
    expect(optionalE164PhoneSchema.parse('')).toBeNull();
  });

  it('only sends codes to Indian mobiles', () => {
    expect(sendPhoneOtpRequestSchema.parse({ phone: '98765 43210' }).phone).toBe('+919876543210');
    const foreign = sendPhoneOtpRequestSchema.safeParse({ phone: '+44 7911 123456' });
    expect(foreign.success || foreign.error.issues[0]?.message).toBe(
      'We can only text codes to Indian mobile numbers',
    );
  });

  it('requires the proof on QR join and normalizes the phone', () => {
    expect(qrJoinRequestSchema.safeParse({ name: 'Riya', phone: '9876543210' }).success).toBe(
      false,
    );
    expect(
      qrJoinRequestSchema.parse({
        name: 'Riya',
        phone: '9876543210',
        verificationToken: 'v'.repeat(43),
      }).phone,
    ).toBe('+919876543210');
  });

  it('lets QR settings clear the phone without a proof', () => {
    const parsed = updateQrSettingsRequestSchema.parse({
      enabled: true,
      escalationMinutes: 3,
      guestPhone: '',
      brandColor: '',
    });
    expect(parsed.guestPhone).toBeNull();
    expect(parsed.guestPhoneVerificationToken).toBeUndefined();
  });
});
