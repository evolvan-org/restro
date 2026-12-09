import { Prisma } from '@rms/db';

import {
  expireOverdueBookings,
  findHoldingReservation,
  findReservationGraceMinutes,
  reconcileRestaurantTableStatuses,
  reconcileTableStatus,
} from './table-lifecycle';

// REST-143: a reserved table must stay Reserved through the late-arrival grace period.
const NOW = new Date('2026-12-09T09:00:00.000Z');
const minutes = (count: number): Date => new Date(NOW.getTime() + count * 60_000);
const RESTAURANT = 'r1';
const TABLE = 't3';

type FakeReservation = {
  id: string;
  tableId: string | null;
  status: 'BOOKED' | 'SEATED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
  reservationAt: Date;
  createdByUserId: string;
};

type Where = {
  tableId?: string;
  status?: string;
  reservationAt?: { gte?: Date; lte?: Date };
};

/** A small in-memory stand-in for the Prisma calls the lifecycle helpers make. */
function fakeDb(options: {
  statusCode?: string;
  graceMinutes?: number | null;
  reservations?: FakeReservation[];
  activeOrder?: boolean;
}) {
  const reservations = options.reservations ?? [];
  const matches = (row: FakeReservation, where: Where): boolean =>
    (where.tableId === undefined || row.tableId === where.tableId) &&
    (where.status === undefined || row.status === where.status) &&
    (where.reservationAt?.gte === undefined ||
      row.reservationAt.getTime() >= where.reservationAt.gte.getTime()) &&
    (where.reservationAt?.lte === undefined ||
      row.reservationAt.getTime() <= where.reservationAt.lte.getTime());

  const db = {
    restaurant: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          options.graceMinutes === null
            ? null
            : { reservationGraceMinutes: options.graceMinutes ?? 15 },
        ),
    },
    reservation: {
      findFirst: jest.fn(({ where }: { where: Where }) => {
        const found = reservations
          .filter((row) => matches(row, where))
          .sort((a, b) => a.reservationAt.getTime() - b.reservationAt.getTime());
        return Promise.resolve(found[0] ?? null);
      }),
    },
    order: {
      findFirst: jest.fn().mockResolvedValue(options.activeOrder ? { id: 'o1' } : null),
    },
    restaurantTable: {
      findFirst: jest.fn().mockResolvedValue({
        currentStatus: { code: options.statusCode ?? 'AVAILABLE' },
        currentStatusId: options.statusCode ?? 'AVAILABLE',
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    tableStatus: {
      // Status ids equal their codes, so assertions read naturally.
      findFirst: jest.fn(({ where }: { where: { code: string } }) =>
        Promise.resolve({ id: where.code }),
      ),
      findMany: jest
        .fn()
        .mockResolvedValue(
          ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'NEEDS_CLEANING'].map((code) => ({ code })),
        ),
    },
    tableStatusAuditLog: { create: jest.fn().mockResolvedValue({}) },
    $executeRaw: jest.fn().mockResolvedValue(0),
  };
  return db;
}

type FakeDb = ReturnType<typeof fakeDb>;
const asClient = (db: FakeDb): Prisma.TransactionClient =>
  db as unknown as Prisma.TransactionClient;

function booking(reservationAt: Date, overrides: Partial<FakeReservation> = {}): FakeReservation {
  return {
    id: 'res1',
    tableId: TABLE,
    status: 'BOOKED',
    reservationAt,
    createdByUserId: 'u1',
    ...overrides,
  };
}

/** The status code reconcileTableStatus wrote, or null if it left the table alone. */
function writtenStatus(db: FakeDb): string | null {
  const call = db.restaurantTable.update.mock.calls[0] as
    [{ data: { currentStatusId: string } }] | undefined;
  return call ? call[0].data.currentStatusId : null;
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(NOW);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('findHoldingReservation', () => {
  it('returns a booking whose time has passed while it is inside the grace period', async () => {
    const db = fakeDb({ reservations: [booking(minutes(-1))] });
    await expect(findHoldingReservation(asClient(db), RESTAURANT, TABLE)).resolves.toMatchObject({
      id: 'res1',
    });
  });

  it('queries the window from the restaurant grace to the lead time, for BOOKED rows only', async () => {
    const db = fakeDb({ graceMinutes: 10 });
    await findHoldingReservation(asClient(db), RESTAURANT, TABLE);
    expect(db.reservation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          restaurantId: RESTAURANT,
          tableId: TABLE,
          status: 'BOOKED',
          reservationAt: { gte: minutes(-10), lte: minutes(90) },
        },
        orderBy: [{ reservationAt: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('ignores a booking once the grace period has passed', async () => {
    const db = fakeDb({ graceMinutes: 15, reservations: [booking(minutes(-16))] });
    await expect(findHoldingReservation(asClient(db), RESTAURANT, TABLE)).resolves.toBeNull();
  });

  it('ignores bookings further ahead than the lead time', async () => {
    const db = fakeDb({ reservations: [booking(minutes(91))] });
    await expect(findHoldingReservation(asClient(db), RESTAURANT, TABLE)).resolves.toBeNull();
  });

  it.each(['SEATED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const)(
    'ignores a %s reservation in the window',
    async (status) => {
      const db = fakeDb({ reservations: [booking(minutes(-1), { status })] });
      await expect(findHoldingReservation(asClient(db), RESTAURANT, TABLE)).resolves.toBeNull();
    },
  );

  it('picks the earliest booking when several are in the window', async () => {
    const db = fakeDb({
      reservations: [booking(minutes(60), { id: 'later' }), booking(minutes(-5), { id: 'late' })],
    });
    await expect(findHoldingReservation(asClient(db), RESTAURANT, TABLE)).resolves.toMatchObject({
      id: 'late',
    });
  });

  it('falls back to the default grace when the restaurant row is missing', async () => {
    const db = fakeDb({ graceMinutes: null });
    await expect(findReservationGraceMinutes(asClient(db), RESTAURANT)).resolves.toBe(15);
  });

  it('with no grace, a booking is released right after its time', async () => {
    const db = fakeDb({ graceMinutes: 0, reservations: [booking(new Date(NOW.getTime() - 1))] });
    await expect(findHoldingReservation(asClient(db), RESTAURANT, TABLE)).resolves.toBeNull();
  });
});

describe('reconcileTableStatus', () => {
  it('keeps a late guest’s table RESERVED instead of reverting it to AVAILABLE (REST-143)', async () => {
    const db = fakeDb({ statusCode: 'RESERVED', reservations: [booking(minutes(-1))] });
    await reconcileTableStatus(asClient(db), RESTAURANT, TABLE);
    expect(writtenStatus(db)).toBeNull(); // Already RESERVED: nothing to change.
  });

  it('reserves a free table for a booking that is due or a few minutes late', async () => {
    const db = fakeDb({ statusCode: 'AVAILABLE', reservations: [booking(minutes(-5))] });
    await reconcileTableStatus(asClient(db), RESTAURANT, TABLE);
    expect(writtenStatus(db)).toBe('RESERVED');
    // A system change on behalf of the booking's creator is audited.
    expect(db.tableStatusAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ toStatusId: 'RESERVED', actorUserId: 'u1', isManual: false }),
    });
  });

  it('releases the table once the grace period has passed', async () => {
    const db = fakeDb({
      statusCode: 'RESERVED',
      graceMinutes: 15,
      reservations: [booking(minutes(-20))],
    });
    await reconcileTableStatus(asClient(db), RESTAURANT, TABLE);
    expect(writtenStatus(db)).toBe('AVAILABLE');
  });

  it('follows the restaurant’s own grace setting', async () => {
    const db = fakeDb({
      statusCode: 'RESERVED',
      graceMinutes: 30,
      reservations: [booking(minutes(-20))],
    });
    await reconcileTableStatus(asClient(db), RESTAURANT, TABLE);
    expect(writtenStatus(db)).toBeNull();
  });

  it('marks the table OCCUPIED when an order is open, even with a late booking', async () => {
    const db = fakeDb({
      statusCode: 'RESERVED',
      activeOrder: true,
      reservations: [booking(minutes(-1))],
    });
    await reconcileTableStatus(asClient(db), RESTAURANT, TABLE);
    expect(writtenStatus(db)).toBe('OCCUPIED');
  });

  it('marks the table OCCUPIED when a party is seated', async () => {
    const db = fakeDb({
      statusCode: 'RESERVED',
      reservations: [booking(minutes(-1), { status: 'SEATED' })],
    });
    await reconcileTableStatus(asClient(db), RESTAURANT, TABLE);
    expect(writtenStatus(db)).toBe('OCCUPIED');
  });

  it('never touches a table waiting to be cleaned', async () => {
    const db = fakeDb({ statusCode: 'NEEDS_CLEANING', reservations: [booking(minutes(-1))] });
    await reconcileTableStatus(asClient(db), RESTAURANT, TABLE);
    expect(db.restaurantTable.update).not.toHaveBeenCalled();
    expect(db.reservation.findFirst).not.toHaveBeenCalled();
  });

  it('frees a table whose booking was marked a no-show', async () => {
    const db = fakeDb({
      statusCode: 'RESERVED',
      reservations: [booking(minutes(-1), { status: 'NO_SHOW' })],
    });
    await reconcileTableStatus(asClient(db), RESTAURANT, TABLE);
    expect(writtenStatus(db)).toBe('AVAILABLE');
  });
});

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
    await expect(expireOverdueBookings(asClient(db), RESTAURANT)).resolves.toBe(2);

    const { text, values } = sqlOf(db.$executeRaw.mock.calls[0] as unknown[]);
    expect(text).toContain("SET status = 'NO_SHOW'");
    expect(text).toContain("r.status = 'BOOKED'");
    expect(text).toContain(
      'r.reservation_at < NOW() - (LEAST(GREATEST(restaurant.reservation_grace_minutes',
    );
    expect(text).toContain('o.reservation_id = r.id');
    expect(text).toContain("o.status IN ('OPEN', 'SUBMITTED')");
    // Tenant-scoped, and the grace is clamped to the allowed range.
    expect(values).toEqual(expect.arrayContaining([RESTAURANT, 0, 60]));
  });
});

describe('reconcileRestaurantTableStatuses', () => {
  it('expires overdue bookings first, then holds tables through the grace period', async () => {
    const db = fakeDb({});
    await reconcileRestaurantTableStatuses(asClient(db), RESTAURANT);

    expect(db.$executeRaw).toHaveBeenCalledTimes(2);
    const expire = sqlOf(db.$executeRaw.mock.calls[0] as unknown[]);
    const reconcile = sqlOf(db.$executeRaw.mock.calls[1] as unknown[]);
    expect(expire.text).toContain("SET status = 'NO_SHOW'");
    expect(reconcile.text).toContain(
      'JOIN restaurants restaurant ON restaurant.id = rt.restaurant_id',
    );
    expect(reconcile.text).toContain(
      'r.reservation_at BETWEEN NOW() - (LEAST(GREATEST(restaurant.reservation_grace_minutes',
    );
    expect(reconcile.text).not.toContain('r.reservation_at BETWEEN NOW() AND');
    expect(reconcile.values).toEqual(expect.arrayContaining([RESTAURANT, 0, 60, 90]));
  });

  it('fails before changing anything when a lifecycle status is not configured', async () => {
    const db = fakeDb({});
    db.tableStatus.findMany.mockResolvedValueOnce([{ code: 'AVAILABLE' }]);
    await expect(reconcileRestaurantTableStatuses(asClient(db), RESTAURANT)).rejects.toThrow(
      'Active table status RESERVED is not configured',
    );
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
});
