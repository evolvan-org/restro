import { completeOnboardingDetailsSchema, onboardingDraftDataSchema } from '@rms/api-contract';

const details = {
  name: 'Spice Route',
  gstRegistered: true,
  gstNumber: '27AABCJ4821K1Z6',
  addressLine1: '14 Linking Road',
  addressLine2: '',
  stateCode: '27',
  district: 'Mumbai Suburban',
  pincode: '400050',
  defaultGstRate: 5,
  maxDiscountPercent: '20',
};

function issues(input: unknown): Record<string, string> {
  const { error } = completeOnboardingDetailsSchema.safeParse(input);
  return Object.fromEntries(
    (error?.issues ?? []).map((issue) => [issue.path.join('.'), issue.message]),
  );
}

describe('onboarding details draft (REST-183)', () => {
  const oldDetails = {
    name: 'Spice Route',
    address: '14 Linking Road, Mumbai',
    gstNumber: '27AABCJ4821K1Z6',
    defaultGstRate: 5,
    maxDiscountPercent: '20',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
  };
  const menu = {
    mode: 'manual',
    rows: [
      {
        key: 'm1',
        line: 1,
        category: 'Starters',
        type: 'FOOD',
        name: 'Paneer tikka',
        price: '320',
        description: '',
        available: true,
      },
    ],
  };

  it('upgrades a draft saved before the change and keeps its menu', () => {
    const before = onboardingDraftDataSchema.parse({ menu });
    const parsed = onboardingDraftDataSchema.parse({ details: oldDetails, menu });
    expect(parsed.menu?.rows).toHaveLength(1);
    expect(parsed.menu).toEqual(before.menu);
    expect(parsed.details).toEqual({
      name: 'Spice Route',
      gstRegistered: true,
      gstNumber: '27AABCJ4821K1Z6',
      addressLine1: '14 Linking Road, Mumbai',
      addressLine2: '',
      stateCode: '27',
      district: '',
      pincode: '',
      defaultGstRate: 5,
      maxDiscountPercent: '20',
    });
  });

  it('leaves the state empty when the old GSTIN does not name one', () => {
    const parsed = onboardingDraftDataSchema.parse({ details: { ...oldDetails, gstNumber: '' } });
    expect(parsed.details?.stateCode).toBe('');
  });

  it('keeps a new draft as it is', () => {
    expect(onboardingDraftDataSchema.parse({ details })).toEqual({ details });
  });
});

describe('completing the details step (REST-183)', () => {
  it('returns the structured address', () => {
    expect(completeOnboardingDetailsSchema.parse(details)).toEqual({
      name: 'Spice Route',
      gstNumber: '27AABCJ4821K1Z6',
      defaultGstRate: 5,
      maxDiscountPercent: 20,
      addressDetails: {
        line1: '14 Linking Road',
        line2: null,
        stateCode: '27',
        district: 'Mumbai Suburban',
        pincode: '400050',
      },
    });
  });

  it('charges no GST without a GSTIN, whatever is left in the field', () => {
    expect(
      completeOnboardingDetailsSchema.parse({
        ...details,
        gstRegistered: false,
        gstNumber: 'half-typed',
      }),
    ).toMatchObject({ gstNumber: null, defaultGstRate: 0 });
  });

  it('asks for a GSTIN or the tick box', () => {
    expect(issues({ ...details, gstNumber: ' ' })).toEqual({
      gstNumber: 'Enter your GSTIN, or tick "I don\'t have a GSTIN"',
    });
  });

  it('rejects a GSTIN whose first two digits are not a state code', () => {
    expect(issues({ ...details, gstNumber: '99AABCJ4821K1Z6' })).toEqual({
      gstNumber: 'The first two digits are not a GST state code',
    });
    expect(issues({ ...details, gstNumber: '97AABCJ4821K1Z6' })).toEqual({});
  });

  it('reports a district of another state on the district', () => {
    expect(issues({ ...details, stateCode: '29' })).toEqual({
      district: 'Select a district in this state',
    });
  });

  it('reports a bad PIN code on the PIN code', () => {
    expect(issues({ ...details, pincode: '012345' })).toEqual({
      pincode: 'Enter a 6-digit PIN code',
    });
  });

  it('reports every missing field at once', () => {
    const missing = {
      ...details,
      gstNumber: '',
      addressLine1: '',
      stateCode: '',
      district: '',
      pincode: '',
      maxDiscountPercent: '',
    };
    expect(Object.keys(issues(missing)).sort()).toEqual([
      'addressLine1',
      'district',
      'gstNumber',
      'maxDiscountPercent',
      'pincode',
      'stateCode',
    ]);
  });
});
