import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { OTP_MAX_ATTEMPTS, OTP_RESEND_COOLDOWN_SECONDS } from '@rms/api-contract';
import type { Prisma } from '@rms/db';

import type { RateLimitRepository } from '../common/rate-limit/rate-limit.repository';
import { RateLimitService } from '../common/rate-limit/rate-limit.service';
import type {
  OtpChallengeRecord,
  OtpScope,
  PhoneVerificationRepository,
} from './phone-verification.repository';
import {
  OTP_QR_SENDS_PER_IP_HOUR,
  OTP_QR_SENDS_PER_RESTAURANT_HOUR,
  OTP_SENDS_PER_IP_HOUR,
  OTP_SENDS_PER_PHONE_HOUR,
  PhoneVerificationService,
} from './phone-verification.service';
import {
  OtpDeliveryUnavailableError,
  OtpRecipientRejectedError,
  type OtpSender,
} from './sender/otp-sender';

/** Records sends and accepts a fixed code, like SMS_PROVIDER=fake. */
class FakeSender implements OtpSender {
  readonly name = 'fake';
  readonly outbox: { to: string; code: string; idempotencyKey: string }[] = [];
  constructor(readonly fixedCode: string) {}
  isAvailable(): boolean {
    return true;
  }
  send(message: { to: string; code: string; idempotencyKey: string }): Promise<void> {
    this.outbox.push(message);
    return Promise.resolve();
  }
}

type Row = OtpChallengeRecord & {
  scope: OtpScope;
  createdAt: Date;
  tokenHash: string | null;
  consumedAt: Date | null;
};

/** Behaves like the Postgres-backed repository, in memory. */
class MemoryChallenges {
  rows: Row[] = [];

  latestSentAt(scope: OtpScope, phone: string): Promise<Date | null> {
    const mine = this.rows.filter((row) => sameScope(row, scope) && row.phone === phone);
    return Promise.resolve(mine.at(-1)?.createdAt ?? null);
  }

  create(input: {
    id: string;
    scope: OtpScope;
    phone: string;
    codeHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    for (const row of this.rows) {
      if (sameScope(row, input.scope) && row.phone === input.phone && !row.verifiedAt) {
        row.expiresAt = input.now;
      }
    }
    this.rows.push({
      id: input.id,
      scope: input.scope,
      phone: input.phone,
      codeHash: input.codeHash,
      attemptCount: 0,
      expiresAt: input.expiresAt,
      verifiedAt: null,
      createdAt: new Date(),
      tokenHash: null,
      consumedAt: null,
    });
    return Promise.resolve();
  }

  delete(id: string): Promise<void> {
    this.rows = this.rows.filter((row) => row.id !== id);
    return Promise.resolve();
  }

  find(scope: OtpScope, id: string): Promise<OtpChallengeRecord | null> {
    const row = this.rows.find((candidate) => candidate.id === id && sameScope(candidate, scope));
    return Promise.resolve(row ? { ...row } : null);
  }

  recordAttempt(id: string, max: number): Promise<number | null> {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row || row.attemptCount >= max || row.verifiedAt) return Promise.resolve(null);
    row.attemptCount += 1;
    return Promise.resolve(row.attemptCount);
  }

  markVerified(input: {
    id: string;
    tokenHash: string;
    verifiedAt: Date;
    proofExpiresAt: Date;
  }): Promise<boolean> {
    const row = this.rows.find((candidate) => candidate.id === input.id);
    if (!row || row.verifiedAt) return Promise.resolve(false);
    row.verifiedAt = input.verifiedAt;
    row.tokenHash = input.tokenHash;
    row.expiresAt = input.proofExpiresAt;
    return Promise.resolve(true);
  }

  consumeIn(
    _tx: unknown,
    input: { scope: OtpScope; phone: string; tokenHash: string; now: Date },
  ): Promise<Date | null> {
    const row = this.rows.find(
      (candidate) =>
        candidate.tokenHash === input.tokenHash &&
        sameScope(candidate, input.scope) &&
        candidate.phone === input.phone &&
        candidate.verifiedAt !== null &&
        candidate.consumedAt === null &&
        candidate.expiresAt > input.now,
    );
    if (!row) return Promise.resolve(null);
    row.consumedAt = input.now;
    return Promise.resolve(row.verifiedAt);
  }

  deleteExpiredBefore(): Promise<void> {
    return Promise.resolve();
  }
}

function sameScope(row: Row, scope: OtpScope): boolean {
  return row.scope.purpose === scope.purpose && row.scope.restaurantId === scope.restaurantId;
}

class MemoryCounters {
  private counts = new Map<string, number>();
  increment(input: { action: string; subjectHash: string; windowStart: Date }): Promise<number> {
    const key = `${input.action}:${input.subjectHash}:${input.windowStart.getTime()}`;
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return Promise.resolve(count);
  }
  deleteExpired(): Promise<void> {
    return Promise.resolve();
  }
}

const PHONE = '+919876543210';
const GUEST: OtpScope = { purpose: 'GUEST_INTAKE', restaurantId: 'r1' };
const TX = {} as Prisma.TransactionClient;

function setup(sms: OtpSender = new FakeSender('123456'), env: Record<string, string> = {}) {
  const config = {
    getOrThrow: () => 'test-secret-at-least-16',
    get: (key: string) => env[key],
  } as unknown as ConfigService;
  const challenges = new MemoryChallenges();
  const rateLimit = new RateLimitService(
    new MemoryCounters() as unknown as RateLimitRepository,
    config,
  );
  const service = new PhoneVerificationService(
    challenges as unknown as PhoneVerificationRepository,
    rateLimit,
    config,
    sms,
  );
  return { service, challenges, sms };
}

async function sendAndVerify(service: PhoneVerificationService, scope = GUEST, phone = PHONE) {
  const sent = await service.send(scope, phone, { ip: '1.1.1.1' });
  return service.verify(scope, { challengeId: sent.challengeId, code: '123456' }, '1.1.1.1');
}

/** Lets the next send skip the resend cooldown. */
function age(challenges: MemoryChallenges): void {
  for (const row of challenges.rows) {
    row.createdAt = new Date(Date.now() - (OTP_RESEND_COOLDOWN_SECONDS + 1) * 1000);
  }
}

describe('PhoneVerificationService with PHONE_VERIFICATION_DISABLED', () => {
  it('tells the web whether a code is required', () => {
    expect(setup().service.publicConfig()).toEqual({ required: true });
    expect(
      setup(undefined, { PHONE_VERIFICATION_DISABLED: 'true' }).service.publicConfig(),
    ).toEqual({ required: false });
  });

  it('accepts a phone with no proof when switched off', async () => {
    const { service } = setup(undefined, { PHONE_VERIFICATION_DISABLED: 'true' });
    await expect(service.consumeIn(TX, GUEST, PHONE, undefined)).resolves.toBeInstanceOf(Date);
  });

  it('still demands a proof when the flag is anything but "true"', async () => {
    const { service } = setup(undefined, { PHONE_VERIFICATION_DISABLED: 'false' });
    await expect(service.consumeIn(TX, GUEST, PHONE, undefined)).rejects.toMatchObject({
      response: { code: 'PHONE_VERIFICATION_REQUIRED' },
    });
  });
});

describe('PhoneVerificationService (REST-116)', () => {
  it('sends a code and swaps the right code for a single-use proof', async () => {
    const { service, sms } = setup();
    const sent = await service.send(GUEST, PHONE, { ip: '1.1.1.1' });
    expect((sms as FakeSender).outbox).toEqual([
      { to: PHONE, code: '123456', idempotencyKey: sent.challengeId },
    ]);

    const proof = await service.verify(
      GUEST,
      { challengeId: sent.challengeId, code: '123456' },
      '1.1.1.1',
    );
    expect(proof.phone).toBe(PHONE);
    await expect(
      service.consumeIn(TX, GUEST, PHONE, proof.verificationToken),
    ).resolves.toBeInstanceOf(Date);
    // Single use.
    await expect(
      service.consumeIn(TX, GUEST, PHONE, proof.verificationToken),
    ).rejects.toMatchObject({
      response: { code: 'PHONE_VERIFICATION_REQUIRED' },
    });
  });

  it('stores only a hash of the code, never the code itself', async () => {
    const { service, challenges } = setup();
    await service.send(GUEST, PHONE, { ip: '1.1.1.1' });
    expect(challenges.rows[0]?.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(challenges.rows[0]?.codeHash).not.toContain('123456');
  });

  it('counts wrong codes and locks the code after the last attempt', async () => {
    const { service } = setup();
    const sent = await service.send(GUEST, PHONE, { ip: '1.1.1.1' });
    const wrong = { challengeId: sent.challengeId, code: '000000' };

    await expect(service.verify(GUEST, wrong, '1.1.1.1')).rejects.toMatchObject({
      response: { message: `That code is wrong. ${OTP_MAX_ATTEMPTS - 1} attempts left.` },
    });
    for (let i = 2; i < OTP_MAX_ATTEMPTS; i += 1) {
      await service.verify(GUEST, wrong, '1.1.1.1').catch(() => undefined);
    }
    const last = await service.verify(GUEST, wrong, '1.1.1.1').catch((error: unknown) => error);
    expect((last as HttpException).getStatus()).toBe(429);
    // Even the right code no longer works.
    const right = await service
      .verify(GUEST, { ...wrong, code: '123456' }, '1.1.1.1')
      .catch((error: unknown) => error);
    expect((right as HttpException).getStatus()).toBe(429);
  });

  it('rejects an expired code and a code that was already used', async () => {
    const { service, challenges } = setup();
    const sent = await service.send(GUEST, PHONE, { ip: '1.1.1.1' });
    const row = challenges.rows[0];
    if (!row) throw new Error('no challenge');
    row.expiresAt = new Date(Date.now() - 1000);
    await expect(
      service.verify(GUEST, { challengeId: sent.challengeId, code: '123456' }, '1.1.1.1'),
    ).rejects.toMatchObject({ response: { message: 'This code has expired. Request a new one.' } });

    row.expiresAt = new Date(Date.now() + 60_000);
    await service.verify(GUEST, { challengeId: sent.challengeId, code: '123456' }, '1.1.1.1');
    await expect(
      service.verify(GUEST, { challengeId: sent.challengeId, code: '123456' }, '1.1.1.1'),
    ).rejects.toMatchObject({
      response: { message: 'This code was already used. Request a new one.' },
    });
  });

  it('only the newest code works after a resend', async () => {
    const { service, challenges } = setup();
    const first = await service.send(GUEST, PHONE, { ip: '1.1.1.1' });
    age(challenges);
    await service.send(GUEST, PHONE, { ip: '1.1.1.1' });
    await expect(
      service.verify(GUEST, { challengeId: first.challengeId, code: '123456' }, '1.1.1.1'),
    ).rejects.toMatchObject({ response: { code: 'PHONE_OTP_INVALID' } });
  });

  it('enforces the resend cooldown and the hourly cap per phone', async () => {
    const { service, challenges } = setup();
    await service.send(GUEST, PHONE, { ip: '1.1.1.1' });
    const tooSoon = await service.send(GUEST, PHONE, { ip: '1.1.1.1' }).catch((e: unknown) => e);
    expect((tooSoon as HttpException).getStatus()).toBe(429);
    expect((tooSoon as HttpException).message).toMatch(/^Wait \d+ seconds? before/);

    for (let i = 1; i < OTP_SENDS_PER_PHONE_HOUR; i += 1) {
      age(challenges);
      await service.send(GUEST, PHONE, { ip: `2.2.2.${i}` });
    }
    age(challenges);
    const capped = await service.send(GUEST, PHONE, { ip: '3.3.3.3' }).catch((e: unknown) => e);
    expect((capped as HttpException).getStatus()).toBe(429);
  });

  describe('shared Wi-Fi limits (REST-179)', () => {
    // A fixed clock keeps every send inside one hourly window.
    beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-25T10:05:00Z') }));
    afterEach(() => jest.useRealTimers());

    const QR: OtpScope = { purpose: 'QR_GUEST_JOIN', restaurantId: 'r1' };
    const SIGN_UP: OtpScope = { purpose: 'OWNER_SIGNUP', restaurantId: null };
    const phoneNumber = (index: number) => `+9198${String(index).padStart(8, '0')}`;
    const status = (sending: Promise<unknown>) =>
      sending.then(
        () => 200,
        (error: HttpException) => error.getStatus(),
      );

    it('limits staff per person, not per IP', async () => {
      const { service } = setup();
      for (let i = 0; i <= OTP_QR_SENDS_PER_IP_HOUR; i += 1) {
        await service.send(GUEST, phoneNumber(i), { ip: '1.1.1.1', actorId: 'staff' });
      }
      // Their sends don't use up the guests' allowance on the same Wi-Fi either.
      expect(await status(service.send(QR, phoneNumber(900), { ip: '1.1.1.1' }))).toBe(200);
    });

    it('allows more QR guests than sign-ups per IP', async () => {
      const qr = setup().service;
      for (let i = 0; i < OTP_QR_SENDS_PER_IP_HOUR; i += 1) {
        await qr.send(QR, phoneNumber(i), { ip: '1.1.1.1' });
      }
      expect(await status(qr.send(QR, phoneNumber(900), { ip: '1.1.1.1' }))).toBe(429);

      const signUp = setup().service;
      for (let i = 0; i < OTP_SENDS_PER_IP_HOUR; i += 1) {
        await signUp.send(SIGN_UP, phoneNumber(i), { ip: '1.1.1.1' });
      }
      expect(await status(signUp.send(SIGN_UP, phoneNumber(900), { ip: '1.1.1.1' }))).toBe(429);
    });

    it('caps QR sends per restaurant without blocking its staff', async () => {
      const { service } = setup();
      for (let i = 0; i < OTP_QR_SENDS_PER_RESTAURANT_HOUR; i += 1) {
        await service.send(QR, phoneNumber(i), { ip: `10.0.0.${i}` });
      }
      expect(await status(service.send(QR, phoneNumber(900), { ip: '10.1.0.1' }))).toBe(429);
      expect(
        await status(service.send(GUEST, phoneNumber(901), { ip: '10.1.0.1', actorId: 'staff' })),
      ).toBe(200);
      const other: OtpScope = { purpose: 'QR_GUEST_JOIN', restaurantId: 'r2' };
      expect(await status(service.send(other, phoneNumber(902), { ip: '10.1.0.1' }))).toBe(200);
    });
  });

  it('never lets a proof cross purpose, restaurant or number', async () => {
    const { service, challenges } = setup();
    const proof = await sendAndVerify(service);
    const token = proof.verificationToken;
    await expect(
      service.consumeIn(TX, { purpose: 'QR_GUEST_JOIN', restaurantId: 'r1' }, PHONE, token),
    ).rejects.toMatchObject({ response: { code: 'PHONE_VERIFICATION_REQUIRED' } });
    await expect(
      service.consumeIn(TX, { purpose: 'GUEST_INTAKE', restaurantId: 'r2' }, PHONE, token),
    ).rejects.toMatchObject({ response: { code: 'PHONE_VERIFICATION_REQUIRED' } });
    await expect(service.consumeIn(TX, GUEST, '+919999999999', token)).rejects.toMatchObject({
      response: { code: 'PHONE_VERIFICATION_REQUIRED' },
    });
    await expect(service.consumeIn(TX, GUEST, PHONE, undefined)).rejects.toMatchObject({
      response: {
        message: [
          'phoneVerificationToken: Verify this phone number with the code we send to it by SMS.',
        ],
      },
    });

    // A proof that outlived its window is refused too.
    const row = challenges.rows[0];
    if (!row) throw new Error('no challenge');
    row.expiresAt = new Date(Date.now() - 1000);
    await expect(service.consumeIn(TX, GUEST, PHONE, token)).rejects.toMatchObject({
      response: { code: 'PHONE_VERIFICATION_REQUIRED' },
    });
  });

  it('reports an unavailable or refusing gateway and frees the cooldown', async () => {
    const down: OtpSender = {
      name: 'down',
      isAvailable: () => true,
      send: () => Promise.reject(new OtpDeliveryUnavailableError('down')),
    };
    const broken = setup(down);
    await expect(broken.service.send(GUEST, PHONE, { ip: '1.1.1.1' })).rejects.toMatchObject({
      response: { code: 'OTP_DELIVERY_UNAVAILABLE' },
    });
    expect(broken.challenges.rows).toHaveLength(0);

    const refusing: OtpSender = {
      name: 'refusing',
      isAvailable: () => true,
      send: () =>
        Promise.reject(new OtpRecipientRejectedError('Twilio 21614', 'Not a mobile number')),
    };
    await expect(
      setup(refusing).service.send(GUEST, PHONE, { ip: '1.1.1.1' }),
    ).rejects.toMatchObject({ status: 400 });

    const unconfigured: OtpSender = {
      name: 'none',
      isAvailable: () => false,
      send: () => Promise.resolve(),
    };
    await expect(
      setup(unconfigured).service.send(GUEST, PHONE, { ip: '1.1.1.1' }),
    ).rejects.toMatchObject({ response: { code: 'OTP_DELIVERY_UNAVAILABLE' } });
  });
});
