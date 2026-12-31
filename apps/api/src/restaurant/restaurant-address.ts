import { formatIndianAddress, type IndianAddress } from '@rms/shared';

export type AddressColumns = {
  addressLine1: string | null;
  addressLine2: string | null;
  addressDistrict: string | null;
  addressStateCode: string | null;
  addressPincode: string | null;
};

/** The structured columns, plus the printed line that bills and receipts read. */
export function toAddressColumns(address: IndianAddress) {
  return {
    address: formatIndianAddress(address),
    addressLine1: address.line1,
    addressLine2: address.line2,
    addressDistrict: address.district,
    addressStateCode: address.stateCode,
    addressPincode: address.pincode,
  };
}

/** Null until the structured address is saved; older restaurants only have the printed text. */
export function toAddressDetails(record: AddressColumns): IndianAddress | null {
  const {
    addressLine1: line1,
    addressLine2: line2,
    addressDistrict: district,
    addressStateCode: stateCode,
    addressPincode: pincode,
  } = record;
  if (line1 === null || district === null || stateCode === null || pincode === null) return null;
  return { line1, line2, district, stateCode, pincode };
}
