/** Formats a decimal-string amount in `currency`, falling back to "CODE amount" for unknown codes. */
export function formatAmount(amount: string, currency: string): string {
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(Number(amount));
  } catch {
    // An unrecognised currency code must not blank the card.
    return `${currency} ${amount}`;
  }
}
