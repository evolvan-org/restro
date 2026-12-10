import { phoneNumberSchema, userPhoneSchema } from '@rms/api-contract';

const TEN_DIGIT_MESSAGE = 'Enter a 10-digit mobile number, with or without +91';

describe('phone number validation', () => {
  it.each([
    ['+91 98765 43210', 'Indian number with +91 and spaces'],
    ['9876543211', 'bare 10-digit number'],
    ['+919876543211', 'compact +91 number'],
    ['919876543211', 'bare 91 followed by 10 national digits'],
    ['+1 415 555 2671', 'non-Indian country code with 10 national digits'],
    ['+44 20 7946 0958', 'UK-style country code with 10 digits in total'],
    ['(022) 2345-6789', 'landline-style punctuation'],
  ])('accepts %s (%s)', (value) => {
    expect(phoneNumberSchema.safeParse(value).success).toBe(true);
  });

  it('accepts an empty string and null (callers decide whether the field is required)', () => {
    expect(phoneNumberSchema.safeParse('').success).toBe(true);
    expect(userPhoneSchema.safeParse(null).success).toBe(true);
  });

  it.each([
    ['+91 1234 5678', 'only 8 national digits after +91'],
    ['+911234567', 'only 7 national digits after +91'],
    ['+91 123456789012', 'more than 10 national digits after +91'],
  ])('rejects %s (%s) with the +91 message', (value) => {
    const result = phoneNumberSchema.safeParse(value);

    expect(result.success).toBe(false);
    expect(result.success ? [] : result.error.issues.map((i) => i.message)).toEqual([
      TEN_DIGIT_MESSAGE,
    ]);
  });

  it.each([
    ['12345', 'fewer than 10 digits, no country code'],
    ['+1 415 555', 'fewer than 10 digits with a non-Indian country code'],
  ])('rejects %s (%s)', (value) => {
    expect(phoneNumberSchema.safeParse(value).success).toBe(false);
  });

  it('rejects a value over 30 characters', () => {
    expect(phoneNumberSchema.safeParse(`+91 ${'9'.repeat(30)}`).success).toBe(false);
  });
});
