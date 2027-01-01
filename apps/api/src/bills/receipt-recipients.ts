import type { ReceiptContact, ReceiptContacts } from './bills.repository';

export type ReceiptRecipient = ReceiptContact & { source: 'RESERVATION' | 'QR_GUEST' };

/**
 * The guest a cashier-recorded payment's receipt goes to when no number was typed: the
 * reservation or walk-in guest, else the QR guest who paid last, else the first QR guest who
 * joined the table. Null when no guest number is known, so the cashier is asked for one.
 */
export function pickReceiptRecipient(contacts: ReceiptContacts | null): ReceiptRecipient | null {
  if (!contacts) return null;
  if (contacts.reservationGuest) return { ...contacts.reservationGuest, source: 'RESERVATION' };
  const qr = contacts.qrPayers[0] ?? contacts.qrGuests[0];
  return qr ? { ...qr, source: 'QR_GUEST' } : null;
}

/**
 * Who gets a receipt when a QR table's shares settle the bill: each guest who paid a share,
 * once per number. With no linked payer it falls back to the single pick above.
 */
export function qrSettlementRecipients(contacts: ReceiptContacts | null): ReceiptRecipient[] {
  if (!contacts) return [];
  const seen = new Set<string>();
  const payers: ReceiptRecipient[] = [];
  for (const payer of contacts.qrPayers) {
    if (seen.has(payer.phone)) continue;
    seen.add(payer.phone);
    payers.push({ ...payer, source: 'QR_GUEST' });
  }
  if (payers.length) return payers;
  const single = pickReceiptRecipient(contacts);
  return single ? [single] : [];
}

/**
 * Masks a receipt recipient for the audit log (REST-134): `a***@gmail.com`, `+91******0001`.
 */
export function maskRecipient(value: string): string {
  const at = value.indexOf('@');
  if (at > 0) return `${value.slice(0, 1)}***${value.slice(at)}`;
  const digits = value.replace(/\D/g, '');
  if (digits.length <= 6) return '*'.repeat(digits.length);
  return `+${digits.slice(0, 2)}${'*'.repeat(digits.length - 6)}${digits.slice(-4)}`;
}
