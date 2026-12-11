import type { ConfigService } from '@nestjs/config';

import type { WhatsAppService } from '../../whatsapp/whatsapp.service';
import { WhatsAppDeliveryError } from '../../whatsapp/whatsapp.types';
import { OtpDeliveryUnavailableError, OtpRecipientRejectedError } from './otp-sender';
import { FAKE_OTP_CODE, WhatsAppOtpSender } from './whatsapp-otp.sender';

function setup(env: Record<string, string>, send = jest.fn().mockResolvedValue('wamid.1')) {
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  const whatsApp = { sendVerificationCode: send } as unknown as WhatsAppService;
  return { sender: new WhatsAppOtpSender(whatsApp, config), send };
}

const META = {
  WA_PROVIDER: 'meta',
  WA_PLATFORM_PHONE_NUMBER_ID: '1234',
  WA_PLATFORM_ACCESS_TOKEN: 'token',
};

describe('WhatsAppOtpSender (REST-116)', () => {
  it('fixes the code in fake mode and is always available', () => {
    const { sender } = setup({ WA_PROVIDER: 'fake' });
    expect(sender.fixedCode).toBe(FAKE_OTP_CODE);
    expect(sender.isAvailable()).toBe(true);
  });

  it('uses random codes with Meta and needs the platform number', () => {
    expect(setup({ WA_PROVIDER: 'meta' }).sender.isAvailable()).toBe(false);
    const { sender } = setup(META);
    expect(sender.fixedCode).toBeUndefined();
    expect(sender.isAvailable()).toBe(true);
  });

  it('sends the restro_verify_code template through WhatsAppService', async () => {
    const { sender, send } = setup(META);
    await sender.send({ to: '+919876543210', code: '482913', idempotencyKey: 'c1' });
    expect(send).toHaveBeenCalledWith({
      toPhone: '+919876543210',
      code: '482913',
      idempotencyKey: 'c1',
    });
  });

  it('tells a fixable recipient problem apart from an outage', async () => {
    const rejected = setup(
      META,
      jest.fn().mockRejectedValue(new WhatsAppDeliveryError(400, '131030')),
    );
    await expect(
      rejected.sender.send({ to: '+919876543210', code: '1', idempotencyKey: 'c' }),
    ).rejects.toBeInstanceOf(OtpRecipientRejectedError);

    for (const metaError of ['NOT_CONFIGURED', '132001', undefined]) {
      const down = setup(
        META,
        jest.fn().mockRejectedValue(new WhatsAppDeliveryError(500, metaError)),
      );
      await expect(
        down.sender.send({ to: '+919876543210', code: '1', idempotencyKey: 'c' }),
      ).rejects.toBeInstanceOf(OtpDeliveryUnavailableError);
    }
  });
});
