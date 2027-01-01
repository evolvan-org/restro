import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

import type { Env } from '../../config/env.validation';
import { OtpDeliveryUnavailableError, OtpRecipientRejectedError } from './otp-sender';
import { TwilioOtpSender } from './twilio-otp.sender';

const ACCOUNT_SID = `AC${'a'.repeat(32)}`;
const API_KEY_SID = `SK${'b'.repeat(32)}`;
const SERVICE_SID = `MG${'c'.repeat(32)}`;
const TWILIO: Record<string, string> = {
  SMS_PROVIDER: 'twilio',
  TWILIO_ACCOUNT_SID: ACCOUNT_SID,
  TWILIO_API_KEY_SID: API_KEY_SID,
  TWILIO_API_KEY_SECRET: 'secret',
  TWILIO_MESSAGING_SERVICE_SID: SERVICE_SID,
};
const MESSAGE = { to: '+919876543210', code: '482913', idempotencyKey: 'c1' };

function setup(env: Record<string, string> = TWILIO): TwilioOtpSender {
  const config = { get: (key: string) => env[key] } as unknown as ConfigService<Env, false>;
  return new TwilioOtpSender(config);
}

function respond(status: number, body: string): jest.SpyInstance {
  return jest.spyOn(global, 'fetch').mockResolvedValue(new Response(body, { status }));
}

describe('TwilioOtpSender (REST-179)', () => {
  let logError: jest.SpyInstance;
  let logWarn: jest.SpyInstance;

  beforeEach(() => {
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    logWarn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('posts the code to the Messages API', async () => {
    const fetchMock = respond(201, '{"sid":"SM1"}');
    await setup().send(MESSAGE);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT_SID}/Messages.json`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe(
      `Basic ${Buffer.from(`${API_KEY_SID}:secret`).toString('base64')}`,
    );
    const form = Object.fromEntries(init.body as URLSearchParams);
    expect(form).toEqual({
      To: '+919876543210',
      MessagingServiceSid: SERVICE_SID,
      ValidityPeriod: '600',
      Body: '482913 is your Restro code to confirm your phone number. It is valid for 10 minutes.',
    });
    // One GSM-7 segment.
    expect(form.Body?.length).toBeLessThanOrEqual(160);
  });

  it.each([
    [21211, "We can't text this number. Check it or use another mobile number."],
    [21614, "We can't text this number. Check it or use another mobile number."],
    [21610, 'This number has blocked our texts. Use another number.'],
  ])('asks for another number on Twilio %s', async (code, userMessage) => {
    respond(400, JSON.stringify({ code }));
    const error = await setup()
      .send(MESSAGE)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OtpRecipientRejectedError);
    expect((error as OtpRecipientRejectedError).userMessage).toBe(userMessage);
  });

  it.each([
    [400, '{"code":21408}'],
    [400, '{"code":21608}'],
    [429, '{"code":20429}'],
    [401, '{"code":20003}'],
    [400, '<html>not json</html>'],
    [400, '{"code":"21211"}'],
    [503, ''],
  ])('reports an outage on HTTP %s %s, without retrying', async (status, body) => {
    const fetchMock = respond(status, body);
    await expect(setup().send(MESSAGE)).rejects.toBeInstanceOf(OtpDeliveryUnavailableError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports an outage on a timeout, without retrying', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    await expect(setup().send(MESSAGE)).rejects.toBeInstanceOf(OtpDeliveryUnavailableError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never logs the phone, the code or the secret', async () => {
    respond(500, '{"code":20500}');
    await setup()
      .send(MESSAGE)
      .catch(() => undefined);
    const logged = JSON.stringify([...logWarn.mock.calls, ...logError.mock.calls]);
    expect(logged).toContain('20500');
    expect(logged).not.toMatch(/9876543210|482913|secret/);
  });

  it('is unavailable, and says so at boot, when a value is missing', () => {
    expect(setup().isAvailable()).toBe(true);
    expect(logError).not.toHaveBeenCalled();
    for (const key of Object.keys(TWILIO).filter((name) => name !== 'SMS_PROVIDER')) {
      logError.mockClear();
      const env = { ...TWILIO };
      delete env[key];
      expect(setup(env).isAvailable()).toBe(false);
      expect(logError).toHaveBeenCalledTimes(1);
    }
    logError.mockClear();
    expect(setup({ SMS_PROVIDER: 'fake' }).isAvailable()).toBe(false);
    expect(logError).not.toHaveBeenCalled();
  });
});
