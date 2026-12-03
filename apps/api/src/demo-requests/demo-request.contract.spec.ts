import { demoRequestSchema } from '@rms/api-contract';

const VALID = {
  name: ' Asha Rao ',
  email: ' Asha@SpiceRoom.in ',
  phone: '+91 98765 43210',
  restaurantName: 'The Spice Room',
  city: 'Pune',
  outletCount: 2,
};

describe('demoRequestSchema', () => {
  it('accepts a valid request, trimming and lowercasing the email', () => {
    const parsed = demoRequestSchema.parse(VALID);

    expect(parsed.name).toBe('Asha Rao');
    expect(parsed.email).toBe('asha@spiceroom.in');
    expect(parsed.message).toBeUndefined();
  });

  it('accepts an optional message and an empty honeypot', () => {
    expect(demoRequestSchema.safeParse({ ...VALID, message: 'Hi', website: '' }).success).toBe(
      true,
    );
  });

  it.each([
    ['zero outlets', { outletCount: 0 }],
    ['fractional outlets', { outletCount: 1.5 }],
    ['NaN outlets (empty number input)', { outletCount: Number.NaN }],
    ['too many outlets', { outletCount: 1001 }],
    ['a short phone number', { phone: '12345' }],
    ['letters in the phone number', { phone: '98765abcde' }],
    ['an empty phone number', { phone: '' }],
    ['an empty restaurant name', { restaurantName: '  ' }],
    ['an empty city', { city: '' }],
    ['an invalid email', { email: 'not-an-email' }],
    ['an overlong message', { message: 'x'.repeat(2001) }],
    ['an unknown key', { plan: 'pro' }],
  ])('rejects %s', (_label, override) => {
    expect(demoRequestSchema.safeParse({ ...VALID, ...override }).success).toBe(false);
  });
});
