import { formatIndianAddress, INDIAN_STATES, isDistrictOfState } from '@rms/shared';

import { toAddressColumns, toAddressDetails } from './restaurant-address';

const address = {
  line1: '14 Linking Road',
  line2: 'Bandra West',
  district: 'Mumbai Suburban',
  stateCode: '27',
  pincode: '400050',
};

describe('Indian states and districts', () => {
  it.each(Object.values(INDIAN_STATES))(
    '$name has unique district names that fit the column',
    ({ districts }) => {
      expect(districts.length).toBeGreaterThan(0);
      expect(new Set(districts).size).toBe(districts.length);
      expect(Math.max(...districts.map((name) => name.length))).toBeLessThanOrEqual(100);
    },
  );

  it('matches a district only with its own state', () => {
    expect(isDistrictOfState('27', 'Mumbai Suburban')).toBe(true);
    expect(isDistrictOfState('29', 'Mumbai Suburban')).toBe(false);
    expect(isDistrictOfState('toString', 'Mumbai Suburban')).toBe(false);
  });
});

describe('restaurant address', () => {
  it('prints line 1, line 2, district, state and PIN', () => {
    expect(formatIndianAddress(address)).toBe(
      '14 Linking Road, Bandra West, Mumbai Suburban, Maharashtra 400050',
    );
  });

  it('leaves out an empty line 2', () => {
    expect(formatIndianAddress({ ...address, line2: null })).toBe(
      '14 Linking Road, Mumbai Suburban, Maharashtra 400050',
    );
  });

  it('fits the longest possible address in the 500-character column', () => {
    const lengths = Object.entries(INDIAN_STATES).flatMap(([stateCode, { districts }]) =>
      districts.map(
        (district) =>
          formatIndianAddress({
            line1: 'a'.repeat(150),
            line2: 'b'.repeat(150),
            district,
            stateCode,
            pincode: '400050',
          }).length,
      ),
    );
    expect(Math.max(...lengths)).toBeLessThanOrEqual(500);
  });

  it('round-trips through the columns', () => {
    const columns = toAddressColumns(address);
    const details = toAddressDetails(columns);
    expect(details).toEqual(address);
    expect(details && toAddressColumns(details)).toEqual(columns);
  });

  it('is null until the structured address is saved', () => {
    expect(toAddressDetails({ ...toAddressColumns(address), addressPincode: null })).toBeNull();
  });
});
