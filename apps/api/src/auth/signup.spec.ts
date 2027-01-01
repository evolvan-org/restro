import type { ConfigService } from '@nestjs/config';

import type { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';

function setup() {
  const provisioning = { provisionOwner: jest.fn().mockRejectedValue(new Error('stop-here')) };
  const phoneVerification = { send: jest.fn(), verify: jest.fn() };
  const service = new AuthService(
    {} as AuthRepository,
    { get: () => undefined } as unknown as ConfigService,
    provisioning as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    phoneVerification as never,
  );
  return { service, provisioning, phoneVerification };
}

describe('public sign-up', () => {
  it('needs no access key', async () => {
    const { service, provisioning } = setup();
    const body = {
      name: 'A',
      restaurantName: 'R',
      email: 'a@b.co',
      phone: '+919876543210',
      phoneVerificationToken: 't'.repeat(43),
      waOptIn: false,
      password: 'password123',
    };
    await expect(service.register(body)).rejects.toThrow('stop-here');
    expect(provisioning.provisionOwner).toHaveBeenCalledWith(body);
  });

  it("passes the visitor's address on, so sign-up codes stay limited per visitor", async () => {
    const { service, phoneVerification } = setup();
    const scope = { purpose: 'OWNER_SIGNUP', restaurantId: null };
    const check = { challengeId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', code: '123456' };
    await service.sendSignupPhoneOtp({ phone: '+919876543210' }, '203.0.113.7');
    await service.verifySignupPhoneOtp(check, '203.0.113.7');
    expect(phoneVerification.send).toHaveBeenCalledWith(scope, '+919876543210', {
      ip: '203.0.113.7',
    });
    expect(phoneVerification.verify).toHaveBeenCalledWith(scope, check, '203.0.113.7');
  });
});
