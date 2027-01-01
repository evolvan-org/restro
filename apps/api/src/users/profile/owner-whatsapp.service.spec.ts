import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

import type { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import {
  OtpDeliveryUnavailableError,
  OtpRecipientRejectedError,
  type OtpSender,
} from '../../phone-verification/sender/otp-sender';
import type { OwnerWhatsAppRepository, PhoneVerificationRecord } from './owner-whatsapp.repository';
import { OwnerWhatsAppService } from './owner-whatsapp.service';

const user = {
  id: 'u1',
  restaurantId: 'r1',
  status: 'ACTIVE' as const,
  waPhone: null,
  waPhoneVerifiedAt: null,
  waOptIn: false,
};

function setup(pending: PhoneVerificationRecord | null = null, env: Record<string, string> = {}) {
  const repository = {
    findUser: jest.fn().mockResolvedValue(user),
    latestPending: jest.fn().mockResolvedValue(pending),
    createVerification: jest.fn(),
    deleteVerification: jest.fn(),
    claimAttempt: jest.fn().mockResolvedValue(true),
    markVerified: jest.fn(),
    setOptIn: jest.fn(),
    setVerifiedNumber: jest.fn(),
    removeNumber: jest.fn(),
  };
  const sender = { name: 'test', isAvailable: jest.fn(() => true), send: jest.fn() };
  const rateLimit = { consume: jest.fn() };
  const config = { get: jest.fn((key: string) => env[key] ?? 'test-secret') };
  const service = new OwnerWhatsAppService(
    repository as unknown as OwnerWhatsAppRepository,
    sender as unknown as OtpSender,
    rateLimit as unknown as RateLimitService,
    config as unknown as ConfigService,
  );
  return { service, repository, sender, rateLimit };
}

/** Sends a code with the mocks and returns the code that went out. */
async function sentCode(
  ctx: ReturnType<typeof setup>,
): Promise<{ id: string; code: string; codeHash: string }> {
  await ctx.service.sendCode('u1', { phone: '+917589008005', optIn: true });
  const created = ctx.repository.createVerification.mock.calls[0][0];
  const code = ctx.sender.send.mock.calls[0][0].code as string;
  return { id: created.id, code, codeHash: created.codeHash };
}

function pendingFrom(
  sent: { id: string; codeHash: string },
  overrides: Partial<PhoneVerificationRecord> = {},
): PhoneVerificationRecord {
  return {
    id: sent.id,
    phone: '+917589008005',
    codeHash: sent.codeHash,
    expiresAt: new Date(Date.now() + 600_000),
    attemptsLeft: 3,
    createdAt: new Date(Date.now() - 60_000),
    ...overrides,
  };
}

describe('OwnerWhatsAppService.sendCode', () => {
  it('sends a 6-digit code, stores only its hash', async () => {
    const ctx = setup();
    const sent = await sentCode(ctx);
    expect(sent.code).toMatch(/^\d{6}$/);
    expect(sent.codeHash).not.toContain(sent.code);
    expect(ctx.rateLimit.consume).toHaveBeenCalledWith('WA_CODE_SEND_HOUR', 'u1', 5, 3_600_000);
    expect(ctx.sender.send).toHaveBeenCalledWith({
      to: '+917589008005',
      code: sent.code,
      idempotencyKey: sent.id,
    });
  });

  it('refuses a new code within 30 seconds of the last one', async () => {
    const ctx = setup(
      pendingFrom({ id: 'v0', codeHash: 'x' }, { createdAt: new Date(Date.now() - 10_000) }),
    );
    await expect(
      ctx.service.sendCode('u1', { phone: '+917589008005', optIn: true }),
    ).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
    expect(ctx.sender.send).not.toHaveBeenCalled();
  });

  it('drops the code and explains when the number is refused', async () => {
    const ctx = setup();
    ctx.sender.send.mockRejectedValue(
      new OtpRecipientRejectedError('Twilio 21614', 'Not a mobile'),
    );
    const error = await ctx.service
      .sendCode('u1', { phone: '+917589008005', optIn: true })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as HttpException).message).toBe('Not a mobile');
    expect(ctx.repository.deleteVerification).toHaveBeenCalled();
  });

  it('drops the code and returns 503 when SMS is down', async () => {
    const ctx = setup();
    ctx.sender.send.mockRejectedValue(new OtpDeliveryUnavailableError('down'));
    await expect(
      ctx.service.sendCode('u1', { phone: '+917589008005', optIn: true }),
    ).rejects.toMatchObject({ status: 503, response: { code: 'OTP_DELIVERY_UNAVAILABLE' } });
    expect(ctx.repository.deleteVerification).toHaveBeenCalled();
  });

  it('returns 503 before creating a code when SMS is not configured', async () => {
    const ctx = setup();
    ctx.sender.isAvailable.mockReturnValue(false);
    await expect(
      ctx.service.sendCode('u1', { phone: '+917589008005', optIn: true }),
    ).rejects.toMatchObject({ status: 503 });
    expect(ctx.repository.createVerification).not.toHaveBeenCalled();
    expect(ctx.sender.send).not.toHaveBeenCalled();
  });
});

describe('OwnerWhatsAppService with PHONE_VERIFICATION_DISABLED', () => {
  it('saves the number as verified without sending a code', async () => {
    const ctx = setup(null, { PHONE_VERIFICATION_DISABLED: 'true' });
    await ctx.service.sendCode('u1', { phone: '+917589008005', optIn: true });
    expect(ctx.repository.setVerifiedNumber).toHaveBeenCalledWith('u1', '+917589008005');
    expect(ctx.sender.send).not.toHaveBeenCalled();
    expect(ctx.repository.createVerification).not.toHaveBeenCalled();
  });
});

describe('OwnerWhatsAppService.verifyCode', () => {
  it('verifies and opts in with the right code', async () => {
    const first = setup();
    const sent = await sentCode(first);
    const ctx = setup(pendingFrom(sent));
    await ctx.service.verifyCode('u1', { code: sent.code });
    expect(ctx.repository.markVerified).toHaveBeenCalledWith({
      userId: 'u1',
      verificationId: sent.id,
      phone: '+917589008005',
    });
  });

  it('reports tries left on a wrong code', async () => {
    const first = setup();
    const sent = await sentCode(first);
    const ctx = setup(pendingFrom(sent));
    const wrong = sent.code === '000000' ? '111111' : '000000';
    await expect(ctx.service.verifyCode('u1', { code: wrong })).rejects.toThrow('2 tries left');
    expect(ctx.repository.markVerified).not.toHaveBeenCalled();
  });

  it('rejects once the code is expired or out of attempts', async () => {
    const ctx = setup(pendingFrom({ id: 'v1', codeHash: 'x' }));
    ctx.repository.claimAttempt.mockResolvedValue(false);
    await expect(ctx.service.verifyCode('u1', { code: '123456' })).rejects.toThrow(/expired/);
  });
});

describe('OwnerWhatsAppService.update', () => {
  it('only opts in a verified number', async () => {
    const ctx = setup();
    await expect(ctx.service.update('u1', { optIn: true })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await ctx.service.update('u1', { optIn: false });
    expect(ctx.repository.setOptIn).toHaveBeenCalledWith('u1', false);
  });
});
