import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  isIpAllowed,
  isRegistrationOpen,
  isValidIpEntry,
  parseIpWhitelist,
} from '@rms/shared/server';

import type { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';

const KEY = 'k'.repeat(20);

describe('registration access rules', () => {
  it('parses a comma-separated whitelist and ignores blanks', () => {
    expect(parseIpWhitelist(' 203.0.113.7, ,10.0.0.0/8 ')).toEqual(['203.0.113.7', '10.0.0.0/8']);
    expect(parseIpWhitelist(undefined)).toEqual([]);
  });

  it('accepts IPs and CIDR ranges and rejects anything else', () => {
    expect(isValidIpEntry('203.0.113.7')).toBe(true);
    expect(isValidIpEntry('10.0.0.0/8')).toBe(true);
    expect(isValidIpEntry('2001:db8::/32')).toBe(true);
    expect(isValidIpEntry('office.example.com')).toBe(false);
    expect(isValidIpEntry('10.0.0.0/33')).toBe(false);
    expect(isValidIpEntry('10.0.0.0/8/8')).toBe(false);
  });

  it('matches single addresses, CIDR ranges and IPv4-mapped IPv6 clients', () => {
    const list = ['203.0.113.7', '198.51.100.0/24'];
    expect(isIpAllowed('203.0.113.7', list)).toBe(true);
    expect(isIpAllowed('::ffff:203.0.113.7', list)).toBe(true);
    expect(isIpAllowed('198.51.100.42', list)).toBe(true);
    expect(isIpAllowed('203.0.113.8', list)).toBe(false);
    expect(isIpAllowed('unknown', list)).toBe(false);
  });

  it('is closed without a configured key, whatever the visitor presents', () => {
    expect(isRegistrationOpen({ ip: '1.2.3.4', providedKey: KEY, whitelist: [] })).toBe(false);
    expect(
      isRegistrationOpen({ ip: '1.2.3.4', providedKey: undefined, accessKey: KEY, whitelist: [] }),
    ).toBe(false);
  });

  it('opens with the right key when there is no whitelist', () => {
    expect(
      isRegistrationOpen({ ip: '1.2.3.4', providedKey: KEY, accessKey: KEY, whitelist: [] }),
    ).toBe(true);
    expect(
      isRegistrationOpen({
        ip: '1.2.3.4',
        providedKey: 'wrong-key-value-xx',
        accessKey: KEY,
        whitelist: [],
      }),
    ).toBe(false);
  });

  it('requires both the key and a whitelisted address when a whitelist is set', () => {
    const whitelist = ['203.0.113.7'];
    expect(
      isRegistrationOpen({ ip: '203.0.113.7', providedKey: KEY, accessKey: KEY, whitelist }),
    ).toBe(true);
    expect(
      isRegistrationOpen({ ip: '198.51.100.1', providedKey: KEY, accessKey: KEY, whitelist }),
    ).toBe(false);
    expect(
      isRegistrationOpen({ ip: '203.0.113.7', providedKey: undefined, accessKey: KEY, whitelist }),
    ).toBe(false);
  });
});

describe('AuthService.register gate', () => {
  function setup(env: Record<string, string | undefined>) {
    const provisioning = { provisionOwner: jest.fn() };
    const phoneVerification = {
      send: jest.fn().mockResolvedValue({ challengeId: 'c' }),
      verify: jest.fn(),
    };
    const config = { get: jest.fn((key: string) => env[key]) };
    const service = new AuthService(
      {} as AuthRepository,
      config as unknown as ConfigService,
      provisioning as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      phoneVerification as never,
      { ensure: () => Promise.resolve() } as never,
    );
    return { service, provisioning, phoneVerification };
  }

  const body = {
    name: 'A',
    restaurantName: 'R',
    email: 'a@b.co',
    phone: '+919876543210',
    phoneVerificationToken: 't'.repeat(43),
    waOptIn: false,
    password: 'password123',
  };

  it('keeps the sign-up phone code behind the same gate (no message when closed)', async () => {
    const closed = setup({});
    await expect(
      closed.service.sendSignupPhoneOtp({ phone: '+919876543210' }, { ip: '203.0.113.7' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      closed.service.verifySignupPhoneOtp(
        { challengeId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', code: '123456' },
        { ip: '203.0.113.7' },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(closed.phoneVerification.send).not.toHaveBeenCalled();

    const open = setup({ REGISTRATION_ACCESS_KEY: KEY });
    await open.service.sendSignupPhoneOtp(
      { phone: '+919876543210' },
      { ip: '203.0.113.7', providedKey: KEY },
    );
    expect(open.phoneVerification.send).toHaveBeenCalledWith(
      { purpose: 'OWNER_SIGNUP', restaurantId: null },
      '+919876543210',
      { ip: '203.0.113.7' },
    );
  });

  it('answers like a missing route and creates nothing when the gate is closed', async () => {
    const { service, provisioning } = setup({});
    await expect(
      service.register(body, { ip: '203.0.113.7', providedKey: KEY }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(provisioning.provisionOwner).not.toHaveBeenCalled();
  });

  it('refuses a wrong key even when the address is allowed', async () => {
    const { service, provisioning } = setup({
      REGISTRATION_ACCESS_KEY: KEY,
      REGISTER_IP_WHITELIST: '203.0.113.7',
    });
    await expect(
      service.register(body, { ip: '203.0.113.7', providedKey: 'not-the-key-at-all' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(provisioning.provisionOwner).not.toHaveBeenCalled();
  });

  it('does not refuse on a valid key and allowed address (proceeds to provisioning)', async () => {
    const { service, provisioning } = setup({
      REGISTRATION_ACCESS_KEY: KEY,
      REGISTER_IP_WHITELIST: '203.0.113.7',
    });
    provisioning.provisionOwner.mockRejectedValue(new Error('stop-here'));
    await expect(service.register(body, { ip: '203.0.113.7', providedKey: KEY })).rejects.toThrow(
      'stop-here',
    );
    expect(provisioning.provisionOwner).toHaveBeenCalled();
  });
});
