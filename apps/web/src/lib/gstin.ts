import { GST_OTHER_TERRITORY_CODE, GSTIN_PATTERN } from '@rms/api-contract';
import { INDIAN_STATES } from '@rms/shared';

export type GstinCheck =
  | { status: 'empty' }
  | { status: 'valid'; stateCode: string; state: string }
  | { status: 'invalid'; message: string };

export function checkGstin(value: string): GstinCheck {
  const gstin = value.trim().toUpperCase();
  if (!gstin) return { status: 'empty' };
  if (gstin.length !== 15) {
    return { status: 'invalid', message: `A GSTIN has 15 characters (${gstin.length} entered)` };
  }
  if (!GSTIN_PATTERN.test(gstin)) return { status: 'invalid', message: 'Check the GSTIN format' };
  const stateCode = gstin.slice(0, 2);
  const state =
    stateCode === GST_OTHER_TERRITORY_CODE ? 'Other Territory' : INDIAN_STATES[stateCode]?.name;
  if (!state) return { status: 'invalid', message: `${stateCode} isn't a GST state code` };
  return { status: 'valid', stateCode, state };
}

/** The state an address can use, from a valid GSTIN; undefined for 97 (Other Territory). */
export function addressStateFromGstin(value: string): string | undefined {
  const gstin = checkGstin(value);
  return gstin.status === 'valid' && INDIAN_STATES[gstin.stateCode] ? gstin.stateCode : undefined;
}
