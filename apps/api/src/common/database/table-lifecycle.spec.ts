import { Prisma } from '@rms/db';

import {
  expireOverdueBookings,
  reconcileRestaurantTableStatuses,
  reconcileTableStatus,
} from './table-lifecycle';

// REST-142/143: the table sweep and per-table reconcile share one SQL rule. Its behaviour against
// real rows is covered by reservation-lifecycle.integration.spec.ts; these pin the SQL shape.
const NOW = new Date('2026-12-09T09:00:00.000Z');
const RESTAURANT = 'r1';
const TABLE = '00000000-0000-4000-8000-000000000003';

function fakeDb(options: { lockedIds?: string[] } = {}) {
  return {
    tableStatus: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'NEEDS_CLEANING'].map((code) => ({ code })),
        ),
    },
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn((strings: TemplateStringsArray) =>
      Promise.resolve(
        strings.join('').includes('statement_timestamp()')
          ? [{ asOf: NOW }]
          : (options.lockedIds ?? []).map((id) => ({ id })),
      ),
    ),
  };
}

type FakeDb = ReturnType<typeof fakeDb>;
const asClient = (db: FakeDb): Prisma.TransactionClient =>
  db as unknown as Prisma.TransactionClient;

/** Flattens a Prisma.Sql (with nested fragments) into its text and bound values. */
function sqlOf(call: unknown[]): { text: string; values: unknown[] } {
  const [strings, ...values] = call as [TemplateStringsArray, ...unknown[]];
  const sql = Prisma.sql(strings, ...values);
  return { text: sql.sql.replace(/\s+/g, ' '), values: sql.values };
}

describe('expireOverdueBookings', () => {
  it('marks still-BOOKED rows past the restaurant grace as NO_SHOW, sparing ones being served', async () => {
    const db = fakeDb({});
    db.$executeRaw.mockResolvedValueOnce(2);
    await expect(expireOverdueBookings(asClient(db), RESTAURANT, NOW)).resolves.toBe(2);

    const { text, values } = sqlOf(db.$executeRaw.mock.calls[0] as unknown[]);
    expect(text).toContain("SET status = 'NO_SHOW'");
    expect(text).toContain("r.status = 'BOOKED'");
    expect(text).toContain(
      'r.reservation_at < ?::timestamptz - (LEAST(GREATEST(restaurant.reservation_grace_minutes',
    );
    expect(text).toContain('o.reservation_id = r.id');
    expect(text).toContain("o.status IN ('OPEN', 'SUBMITTED')");
    // Tenant-scoped, and the grace is clamped to the allowed range.
    expect(values).toEqual(expect.arrayContaining([RESTAURANT, NOW, 0, 60]));
  });
});

const holdWindow =
  'r.reservation_at BETWEEN ?::timestamptz - (LEAST(GREATEST(restaurant.reservation_grace_minutes';

describe('reconcileRestaurantTableStatuses', () => {
  it('expires overdue bookings at the sweep time before working out any table status', async () => {
    const db = fakeDb();
    await expect(reconcileRestaurantTableStatuses(asClient(db), RESTAURANT)).resolves.toEqual(NOW);

    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    const expire = sqlOf(db.$executeRaw.mock.calls[0] as unknown[]);
    expect(expire.text).toContain("SET status = 'NO_SHOW'");
    expect(expire.values).toEqual(expect.arrayContaining([RESTAURANT, NOW]));
  });

  it('holds tables from the lead time before a booking through the restaurant grace after it', async () => {
    const db = fakeDb();
    await reconcileRestaurantTableStatuses(asClient(db), RESTAURANT);

    const lock = db.$queryRaw.mock.calls
      .map((call) => sqlOf(call as unknown[]))
      .find(({ text }) => text.includes('FOR UPDATE OF rt SKIP LOCKED'));
    expect(lock?.text).toContain('JOIN restaurants restaurant ON restaurant.id = rt.restaurant_id');
    expect(lock?.text).toContain(holdWindow);
    expect(lock?.values).toEqual(expect.arrayContaining([RESTAURANT, NOW, 0, 60, 90]));
  });

  it('writes the tables it locked, with the same rule', async () => {
    const db = fakeDb({ lockedIds: [TABLE] });
    await reconcileRestaurantTableStatuses(asClient(db), RESTAURANT);

    expect(db.$executeRaw).toHaveBeenCalledTimes(2);
    const write = sqlOf(db.$executeRaw.mock.calls[1] as unknown[]);
    expect(write.text).toContain('UPDATE restaurant_tables rt');
    expect(write.text).toContain(holdWindow);
    expect(write.values).toEqual(expect.arrayContaining([TABLE]));
  });

  it('fails before changing anything when a lifecycle status is not configured', async () => {
    const db = fakeDb();
    db.tableStatus.findMany.mockResolvedValueOnce([{ code: 'AVAILABLE' }]);
    await expect(reconcileRestaurantTableStatuses(asClient(db), RESTAURANT)).rejects.toThrow(
      'Active table status RESERVED is not configured',
    );
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
});

describe('reconcileTableStatus', () => {
  it('uses the same hold window as the sweep for the one table', async () => {
    const db = fakeDb();
    await reconcileTableStatus(asClient(db), RESTAURANT, TABLE);

    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    const write = sqlOf(db.$executeRaw.mock.calls[0] as unknown[]);
    expect(write.text).toContain(holdWindow);
    expect(write.values).toEqual(expect.arrayContaining([RESTAURANT, NOW, TABLE]));
  });
});
