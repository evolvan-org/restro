import type { ReceiptContacts } from './bills.repository';
import { maskRecipient, pickReceiptRecipient, qrSettlementRecipients } from './receipt-recipients';

const asha = { name: 'Asha', phone: '+919800000001', guestId: 'g-asha', email: null };
const ravi = { name: 'Ravi', phone: '+919800000002', guestId: 'g-ravi', email: null };
const meera = { name: 'Meera', phone: '+919800000003', guestId: 'g-meera', email: null };
const none: ReceiptContacts = { reservationGuest: null, qrPayers: [], qrGuests: [] };

describe('pickReceiptRecipient', () => {
  it('prefers the reservation or walk-in guest', () => {
    expect(
      pickReceiptRecipient({ reservationGuest: asha, qrPayers: [ravi], qrGuests: [meera] }),
    ).toEqual({ ...asha, source: 'RESERVATION' });
  });

  it('then the QR guest who paid last, then the first QR guest who joined', () => {
    expect(pickReceiptRecipient({ ...none, qrPayers: [ravi, meera], qrGuests: [asha] })).toEqual({
      ...ravi,
      source: 'QR_GUEST',
    });
    expect(pickReceiptRecipient({ ...none, qrGuests: [meera, asha] })).toEqual({
      ...meera,
      source: 'QR_GUEST',
    });
  });

  it('returns null when no guest number is known, so the cashier is asked', () => {
    expect(pickReceiptRecipient(none)).toBeNull();
    expect(pickReceiptRecipient(null)).toBeNull();
  });
});

describe('qrSettlementRecipients', () => {
  it('sends to every guest who paid a share, once per number', () => {
    expect(
      qrSettlementRecipients({ ...none, qrPayers: [ravi, meera, ravi], qrGuests: [asha] }),
    ).toEqual([
      { ...ravi, source: 'QR_GUEST' },
      { ...meera, source: 'QR_GUEST' },
    ]);
  });

  it('falls back to the single pick when no share is linked to a guest', () => {
    expect(qrSettlementRecipients({ ...none, qrGuests: [asha] })).toEqual([
      { ...asha, source: 'QR_GUEST' },
    ]);
    expect(qrSettlementRecipients(none)).toEqual([]);
  });
});

describe('maskRecipient (REST-134)', () => {
  it('keeps the first character and the domain of an email', () => {
    expect(maskRecipient('asha@gmail.com')).toBe('a***@gmail.com');
  });

  it('keeps the country code and last four digits of a phone', () => {
    expect(maskRecipient('+919800000001')).toBe('+91******0001');
  });
});
