import { ConflictException } from '@nestjs/common';
import { API_ERROR_CODES } from '@rms/api-contract';
import type { Prisma } from '@rms/db';
import { businessDateFor, businessDayWindow } from '@rms/shared';

import {
  assertBusinessDayOpen,
  fromDateOnly,
  resolveBusinessDate,
  toDateOnly,
} from './database/business-day';

const IST = 'Asia/Kolkata';
const CUTOFF = 240;

describe('businessDateFor', () => {
  it('counts the hours before the cutoff toward the previous day', () => {
    // 03:59 IST on 14 Dec = 22:29 UTC on 13 Dec.
    expect(businessDateFor(new Date('2026-12-13T22:29:00Z'), IST, CUTOFF)).toBe('2026-12-13');
    // 04:00 IST exactly starts the new day.
    expect(businessDateFor(new Date('2026-12-13T22:30:00Z'), IST, CUTOFF)).toBe('2026-12-14');
  });

  it('puts a 01:10 payment on the previous day', () => {
    expect(businessDateFor(new Date('2026-12-13T19:40:00Z'), IST, CUTOFF)).toBe('2026-12-13');
  });

  it('behaves like the calendar date with a midnight cutoff', () => {
    expect(businessDateFor(new Date('2026-12-13T19:40:00Z'), IST, 0)).toBe('2026-12-14');
    expect(businessDateFor(new Date('2026-12-13T18:30:00Z'), IST, 0)).toBe('2026-12-14');
  });

  it('crosses month and year boundaries', () => {
    expect(businessDateFor(new Date('2026-12-31T20:00:00Z'), IST, CUTOFF)).toBe('2026-12-31');
    expect(businessDateFor(new Date('2026-12-31T22:00:00Z'), IST, CUTOFF)).toBe('2026-12-31');
    expect(businessDateFor(new Date('2026-12-31T22:30:00Z'), IST, CUTOFF)).toBe('2027-01-01');
    expect(businessDateFor(new Date('2026-03-01T02:00:00Z'), 'UTC', CUTOFF)).toBe('2026-02-28');
  });

  it('works in a zone west of UTC', () => {
    // 01:30 in New York (EST, UTC-5) on 14 Dec.
    expect(businessDateFor(new Date('2026-12-14T06:30:00Z'), 'America/New_York', CUTOFF)).toBe(
      '2026-12-13',
    );
    expect(businessDateFor(new Date('2026-12-14T09:00:00Z'), 'America/New_York', CUTOFF)).toBe(
      '2026-12-14',
    );
  });
});

describe('businessDayWindow', () => {
  it('runs from one cutoff to the next', () => {
    const window = businessDayWindow('2026-12-13', IST, CUTOFF);
    expect(window.startsAt.toISOString()).toBe('2026-12-12T22:30:00.000Z');
    expect(window.endsAt.toISOString()).toBe('2026-12-13T22:30:00.000Z');
  });

  it('contains exactly the instants businessDateFor assigns to that date', () => {
    const { startsAt, endsAt } = businessDayWindow('2026-12-13', IST, CUTOFF);
    expect(businessDateFor(startsAt, IST, CUTOFF)).toBe('2026-12-13');
    expect(businessDateFor(new Date(startsAt.getTime() - 60_000), IST, CUTOFF)).toBe('2026-12-12');
    expect(businessDateFor(endsAt, IST, CUTOFF)).toBe('2026-12-14');
  });

  it('follows daylight saving in the zone', () => {
    // New York changes to EDT on 8 Mar 2026 at 02:00, so with a midnight cutoff the 8th is 23 hours.
    const { startsAt, endsAt } = businessDayWindow('2026-03-08', 'America/New_York', 0);
    expect(startsAt.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(endsAt.toISOString()).toBe('2026-03-09T04:00:00.000Z');
    // After the change, a 04:00 cutoff is already on EDT (UTC-4).
    expect(businessDayWindow('2026-03-08', 'America/New_York', CUTOFF).startsAt.toISOString()).toBe(
      '2026-03-08T08:00:00.000Z',
    );
  });
});

describe('date helpers', () => {
  it('round-trips a date-only string', () => {
    expect(fromDateOnly(toDateOnly('2026-12-13'))).toBe('2026-12-13');
    expect(toDateOnly('2026-12-13').toISOString()).toBe('2026-12-13T00:00:00.000Z');
  });
});

function fakeTx(options: { latestClosed?: string | null; closedOn?: string[] }) {
  const { latestClosed = null, closedOn = [] } = options;
  return {
    restaurant: {
      findUnique: jest.fn().mockResolvedValue({ timezone: IST, dayClosingCutoffMinute: CUTOFF }),
    },
    dayClosing: {
      findFirst: jest.fn(async (args: { where: { businessDate?: Date }; orderBy?: unknown }) => {
        if (args.where.businessDate) {
          return closedOn.includes(fromDateOnly(args.where.businessDate)) ? { id: 'c1' } : null;
        }
        return latestClosed ? { businessDate: toDateOnly(latestClosed) } : null;
      }),
    },
  } as unknown as Prisma.TransactionClient;
}

describe('resolveBusinessDate', () => {
  const at = new Date('2026-12-13T19:40:00Z'); // 01:10 IST on the 14th → business day the 13th

  it('uses the cutoff-only date when nothing is closed', async () => {
    await expect(resolveBusinessDate(fakeTx({}), 'r1', at)).resolves.toBe('2026-12-13');
  });

  it('keeps the cutoff-only date when it is after the latest closed day', async () => {
    await expect(
      resolveBusinessDate(fakeTx({ latestClosed: '2026-12-12' }), 'r1', at),
    ).resolves.toBe('2026-12-13');
  });

  it('never lands on a closed day: the first day after the latest closed one wins', async () => {
    await expect(
      resolveBusinessDate(fakeTx({ latestClosed: '2026-12-13' }), 'r1', at),
    ).resolves.toBe('2026-12-14');
    await expect(
      resolveBusinessDate(fakeTx({ latestClosed: '2026-12-20' }), 'r1', at),
    ).resolves.toBe('2026-12-21');
  });
});

describe('assertBusinessDayOpen', () => {
  it('passes for an open day', async () => {
    await expect(
      assertBusinessDayOpen(fakeTx({ closedOn: [] }), 'r1', toDateOnly('2026-12-13')),
    ).resolves.toBeUndefined();
  });

  it('throws 409 BUSINESS_DAY_CLOSED for a closed day', async () => {
    const error = await assertBusinessDayOpen(
      fakeTx({ closedOn: ['2026-12-13'] }),
      'r1',
      toDateOnly('2026-12-13'),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: API_ERROR_CODES.BUSINESS_DAY_CLOSED,
    });
  });
});
