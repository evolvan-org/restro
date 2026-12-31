import { INDIAN_STATES } from '@rms/shared';

export type AddressValue = {
  line1: string;
  line2: string;
  stateCode: string;
  district: string;
  pincode: string;
};

/** Sets the state. A new state clears the district, or picks it when the state has only one. */
export function withState(value: AddressValue, stateCode: string): AddressValue {
  if (stateCode === value.stateCode) return value;
  const districts = INDIAN_STATES[stateCode]?.districts ?? [];
  return { ...value, stateCode, district: districts.length === 1 ? (districts[0] ?? '') : '' };
}

/** The warning for an address outside the GSTIN's state, or null when they agree or one is unset. */
export function gstStateMismatch(
  gstStateCode: string | undefined,
  stateCode: string | undefined,
): string | null {
  const gstState = INDIAN_STATES[gstStateCode ?? '']?.name;
  const state = INDIAN_STATES[stateCode ?? '']?.name;
  if (!gstState || !state || gstStateCode === stateCode) return null;
  return `Your GSTIN is registered in ${gstState}, but the address is in ${state}. Bills need the GSTIN of the state the restaurant is in.`;
}
