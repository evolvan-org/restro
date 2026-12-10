import { validateEnv } from './env.validation';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5433/rms',
  JWT_SECRET: 'x',
  RATE_LIMIT_HASH_SECRET: 'a'.repeat(16),
  EMAIL_PROVIDER_API_KEY: 'k',
  EMAIL_FROM_ADDRESS: 'ops@example.com',
  EMAIL_FROM_NAME: 'RMS',
  EMAIL_TEMPLATE_VERIFY_EMAIL_ID: '1',
  EMAIL_TEMPLATE_RESET_PASSWORD_ID: '2',
  EMAIL_TEMPLATE_STAFF_INVITE_ID: '3',
  APP_PUBLIC_URL: 'http://localhost:3001',
  PUSHER_APP_ID: 'a',
  PUSHER_KEY: 'k',
  PUSHER_SECRET: 's',
  PUSHER_CLUSTER: 'ap2',
};

describe('validateEnv (Razorpay)', () => {
  it('defaults to the fake provider with no secrets', () => {
    expect(validateEnv(base).RAZORPAY_PROVIDER).toBe('fake');
  });

  it('allows configured restaurants without platform Razorpay credentials', () => {
    expect(validateEnv({ ...base, RAZORPAY_PROVIDER: 'razorpay' }).RAZORPAY_PROVIDER).toBe(
      'razorpay',
    );
  });

  it('validates the optional credential encryption key', () => {
    expect(() => validateEnv({ ...base, RAZORPAY_ENCRYPTION_KEY: 'invalid' })).toThrow(
      /RAZORPAY_ENCRYPTION_KEY/,
    );
    expect(
      validateEnv({ ...base, RAZORPAY_ENCRYPTION_KEY: '' }).RAZORPAY_ENCRYPTION_KEY,
    ).toBeUndefined();
    expect(
      validateEnv({ ...base, RAZORPAY_ENCRYPTION_KEY: 'ab'.repeat(32) }).RAZORPAY_ENCRYPTION_KEY,
    ).toBe('ab'.repeat(32));
  });
});
