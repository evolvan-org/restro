import type { Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import type { PhoneVerificationService } from '../phone-verification/phone-verification.service';
import { QrSettingsService } from './qr-settings.service';
import type { QrStaffRepository } from './qr-staff.repository';

const ACTOR = {
  restaurantId: 'r1',
  userId: 'u1',
  isOwner: true,
  permissions: [],
} as unknown as Actor;
const VERIFIED_AT = new Date('2026-12-08T10:00:00Z');
const OWNER_PHONE = { phone: '+919812345678', verifiedAt: new Date('2026-11-01T08:00:00Z') };
const TX = {} as Prisma.TransactionClient;

function setup(
  saved: { guestPhone: string | null; guestPhoneVerifiedAt: Date | null },
  ownerPhone: { phone: string; verifiedAt: Date } | null = null,
) {
  const record = {
    qrOrderingEnabled: true,
    qrEscalationMinutes: 3,
    brandColor: null,
    upiQr: null,
    ...saved,
  };
  const phoneState: unknown[] = [];
  const repository = {
    findSettings: jest.fn().mockResolvedValue(record),
    findOwnerPhone: jest.fn().mockResolvedValue(ownerPhone),
    updateSettings: jest.fn(
      async (
        _r: string,
        data: { guestPhone: string | null },
        verifyPhone: (tx: Prisma.TransactionClient) => Promise<Record<string, unknown>>,
      ) => {
        const state = await verifyPhone(TX);
        phoneState.push(state);
        return { ...record, ...data, ...state };
      },
    ),
  };
  const phoneVerification = { consumeIn: jest.fn().mockResolvedValue(VERIFIED_AT) };
  const service = new QrSettingsService(
    repository as unknown as QrStaffRepository,
    phoneVerification as unknown as PhoneVerificationService,
  );
  return { service, phoneVerification, phoneState };
}

const base = { enabled: true, escalationMinutes: 3, brandColor: null };

describe('QR settings contact phone verification (REST-116)', () => {
  it('needs a RESTAURANT_CONTACT proof for a new number and marks it verified', async () => {
    const { service, phoneVerification } = setup({ guestPhone: null, guestPhoneVerifiedAt: null });
    const result = await service.update(ACTOR, {
      ...base,
      guestPhone: '+919876543210',
      guestPhoneVerificationToken: 'v'.repeat(43),
    });
    expect(phoneVerification.consumeIn).toHaveBeenCalledWith(
      TX,
      { purpose: 'RESTAURANT_CONTACT', restaurantId: 'r1' },
      '+919876543210',
      'v'.repeat(43),
      'guestPhoneVerificationToken',
    );
    expect(result.guestPhoneVerified).toBe(true);
  });

  it('keeps an unchanged number without a code, including a legacy spelling of it', async () => {
    const { service, phoneVerification, phoneState } = setup({
      guestPhone: '98765 43210',
      guestPhoneVerifiedAt: null,
    });
    const result = await service.update(ACTOR, { ...base, guestPhone: '+919876543210' });
    expect(phoneVerification.consumeIn).not.toHaveBeenCalled();
    expect(phoneState[0]).toEqual({});
    expect(result.guestPhoneVerified).toBe(false);
  });

  it('clears the number and its verification without a code', async () => {
    const { service, phoneVerification, phoneState } = setup({
      guestPhone: '+919876543210',
      guestPhoneVerifiedAt: VERIFIED_AT,
    });
    const result = await service.update(ACTOR, { ...base, guestPhone: null });
    expect(phoneVerification.consumeIn).not.toHaveBeenCalled();
    expect(phoneState[0]).toEqual({ guestPhoneVerifiedAt: null });
    expect(result.guestPhoneVerified).toBe(false);
  });

  it('refuses a changed number when the proof is missing', async () => {
    const { service, phoneVerification } = setup({
      guestPhone: '+919876543210',
      guestPhoneVerifiedAt: VERIFIED_AT,
    });
    phoneVerification.consumeIn.mockRejectedValue(new Error('verify first'));
    await expect(service.update(ACTOR, { ...base, guestPhone: '+919999999999' })).rejects.toThrow(
      'verify first',
    );
  });
});

describe("QR settings suggest the owner's sign-up phone (REST-185)", () => {
  const unsaved = { guestPhone: null, guestPhoneVerifiedAt: null };

  it("suggests the owner's phone, separate from the saved one, when none is saved", async () => {
    const { service } = setup(unsaved, OWNER_PHONE);
    await expect(service.get(ACTOR)).resolves.toMatchObject({
      guestPhone: null,
      guestPhoneVerified: false,
      suggestedGuestPhone: OWNER_PHONE.phone,
    });
  });

  it('suggests nothing when a phone is already saved', async () => {
    const { service } = setup(
      { guestPhone: '+919876543210', guestPhoneVerifiedAt: VERIFIED_AT },
      OWNER_PHONE,
    );
    await expect(service.get(ACTOR)).resolves.toMatchObject({
      guestPhone: '+919876543210',
      suggestedGuestPhone: null,
    });
  });

  it("never sends the owner's phone to someone who can only view the settings", async () => {
    const { service } = setup(unsaved, OWNER_PHONE);
    const viewer = {
      ...ACTOR,
      isOwner: false,
      permissions: [Permission.SETTINGS_READ],
    } as Actor;
    await expect(service.get(viewer)).resolves.toMatchObject({ suggestedGuestPhone: null });
  });

  it("saves the owner's number as verified without a code", async () => {
    const { service, phoneVerification, phoneState } = setup(unsaved, OWNER_PHONE);
    const result = await service.update(ACTOR, { ...base, guestPhone: OWNER_PHONE.phone });
    expect(phoneVerification.consumeIn).not.toHaveBeenCalled();
    expect(phoneState[0]).toEqual({ guestPhoneVerifiedAt: OWNER_PHONE.verifiedAt });
    expect(result).toMatchObject({
      guestPhone: OWNER_PHONE.phone,
      guestPhoneVerified: true,
      suggestedGuestPhone: null,
    });
  });

  it('still needs a code for any other number', async () => {
    const { service, phoneVerification } = setup(unsaved, OWNER_PHONE);
    await service.update(ACTOR, { ...base, guestPhone: '+919999999999' });
    expect(phoneVerification.consumeIn).toHaveBeenCalledTimes(1);
  });
});
