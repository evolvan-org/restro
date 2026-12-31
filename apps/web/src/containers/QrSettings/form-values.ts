import { QR_DEFAULT_BRAND_COLOR, type QrSettings } from '@rms/api-contract';
import { normalizePhone } from '@rms/shared';

export type QrFormValues = { enabled: boolean; minutes: number; phone: string; brand: string };

/** What the form opens with: saved values first, then the owner's phone and the default colour. */
export function initialQrValues(settings: QrSettings): QrFormValues {
  return {
    enabled: settings.enabled,
    minutes: settings.escalationMinutes,
    phone: settings.guestPhone ?? settings.suggestedGuestPhone ?? '',
    brand: settings.brandColor ?? QR_DEFAULT_BRAND_COLOR,
  };
}

/**
 * REST-116: a new or different number must be confirmed with an SMS code. Clearing it needs none,
 * and neither does the owner's number, which sign-up already verified.
 */
export function needsPhoneCode(typedPhone: string, settings: QrSettings): boolean {
  const saved = settings.guestPhone ?? '';
  return (
    typedPhone !== '' &&
    typedPhone !== (normalizePhone(saved) ?? saved) &&
    typedPhone !== settings.suggestedGuestPhone
  );
}

/** A suggested phone counts as a change, because guests only see it once it is saved. */
export function isQrFormDirty(
  values: Pick<QrFormValues, 'enabled' | 'minutes' | 'brand'>,
  typedPhone: string,
  settings: QrSettings,
): boolean {
  return (
    values.enabled !== settings.enabled ||
    values.minutes !== settings.escalationMinutes ||
    typedPhone !== (settings.guestPhone ?? '') ||
    // An empty colour means the default.
    (values.brand || QR_DEFAULT_BRAND_COLOR).toUpperCase() !==
      (settings.brandColor ?? QR_DEFAULT_BRAND_COLOR)
  );
}
