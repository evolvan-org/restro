import { validateEnv } from './env.validation';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5433/rms',
  JWT_SECRET: 'x',
  ADMIN_JWT_SECRET: 'a'.repeat(32),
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

describe('validateEnv (Master Admin)', () => {
  it('needs an admin secret of 32+ characters that is not the restaurant one', () => {
    expect(() => validateEnv({ ...base, ADMIN_JWT_SECRET: undefined })).toThrow(/ADMIN_JWT_SECRET/);
    expect(() => validateEnv({ ...base, ADMIN_JWT_SECRET: 'short' })).toThrow(/ADMIN_JWT_SECRET/);
    expect(() => validateEnv({ ...base, JWT_SECRET: base.ADMIN_JWT_SECRET })).toThrow(
      /must differ from JWT_SECRET/,
    );
  });
});

describe('validateEnv (SMS codes)', () => {
  it('defaults to the fake provider', () => {
    expect(validateEnv(base).SMS_PROVIDER).toBe('fake');
  });

  it('boots with Twilio selected but not configured', () => {
    const env = validateEnv({
      ...base,
      SMS_PROVIDER: 'twilio',
      TWILIO_ACCOUNT_SID: '',
      TWILIO_API_KEY_SID: '',
      TWILIO_API_KEY_SECRET: '',
      TWILIO_MESSAGING_SERVICE_SID: '',
    });
    expect(env.SMS_PROVIDER).toBe('twilio');
    expect(env.TWILIO_ACCOUNT_SID).toBeUndefined();
    expect(env.TWILIO_API_KEY_SECRET).toBeUndefined();
  });

  it.each(['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY_SID', 'TWILIO_MESSAGING_SERVICE_SID'])(
    'rejects a malformed %s',
    (key) => {
      expect(() => validateEnv({ ...base, [key]: 'XX123' })).toThrow(new RegExp(key));
    },
  );
});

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
