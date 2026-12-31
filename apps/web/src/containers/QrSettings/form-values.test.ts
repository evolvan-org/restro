import { QR_DEFAULT_BRAND_COLOR, type QrSettings } from '@rms/api-contract';

import { initialQrValues, isQrFormDirty, needsPhoneCode } from './form-values';

const OWNER_PHONE = '+919812345678';
const SAVED_PHONE = '+919876543210';

function settings(overrides: Partial<QrSettings> = {}): QrSettings {
  return {
    enabled: true,
    escalationMinutes: 3,
    guestPhone: null,
    guestPhoneVerified: false,
    suggestedGuestPhone: null,
    brandColor: null,
    hasUpiQr: false,
    upiQrUpdatedAt: null,
    ...overrides,
  };
}

function dirtyOnOpen(saved: QrSettings): boolean {
  const values = initialQrValues(saved);
  return isQrFormDirty(values, values.phone, saved);
}

describe('QR settings form values (REST-185)', () => {
  it("opens with the owner's phone and the default colour when nothing is saved", () => {
    expect(initialQrValues(settings({ suggestedGuestPhone: OWNER_PHONE }))).toEqual({
      enabled: true,
      minutes: 3,
      phone: OWNER_PHONE,
      brand: QR_DEFAULT_BRAND_COLOR,
    });
  });

  it('keeps saved values over the suggestion and the default', () => {
    const saved = settings({
      guestPhone: SAVED_PHONE,
      suggestedGuestPhone: OWNER_PHONE,
      brandColor: '#1F4E79',
    });
    expect(initialQrValues(saved)).toMatchObject({ phone: SAVED_PHONE, brand: '#1F4E79' });
    expect(dirtyOnOpen(saved)).toBe(false);
  });

  it('does not count the default colour alone as a change', () => {
    expect(dirtyOnOpen(settings())).toBe(false);
  });

  it('counts a new colour, and clearing a saved one, as a change', () => {
    const values = initialQrValues(settings());
    expect(isQrFormDirty({ ...values, brand: '#1F4E79' }, '', settings())).toBe(true);
    expect(isQrFormDirty({ ...values, brand: '' }, '', settings({ brandColor: '#1F4E79' }))).toBe(
      true,
    );
  });

  it('lets a suggested phone be saved without a code', () => {
    const saved = settings({ suggestedGuestPhone: OWNER_PHONE });
    expect(dirtyOnOpen(saved)).toBe(true);
    expect(needsPhoneCode(OWNER_PHONE, saved)).toBe(false);
  });

  it('needs a code for any other number, but not for the saved one or an empty box', () => {
    const suggested = settings({ suggestedGuestPhone: OWNER_PHONE });
    expect(needsPhoneCode(SAVED_PHONE, suggested)).toBe(true);
    expect(needsPhoneCode('', suggested)).toBe(false);
    expect(needsPhoneCode(SAVED_PHONE, settings({ guestPhone: '98765 43210' }))).toBe(false);
  });
});
