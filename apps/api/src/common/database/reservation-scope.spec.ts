import { Prisma } from '@rms/db';

import {
  findHoldingReservation,
  findReservationGraceMinutes,
  holdingReservationWhere,
  liveReservationWhere,
} from './reservation-scope';

// REST-143/144: the Prisma side of the reservation hold rules.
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

describe('liveReservationWhere', () => {
  it('keeps every SEATED party and BOOKED rows from the end of the grace period onwards', () => {
    expect(liveReservationWhere(NOW, 15)).toEqual({
      OR: [{ status: 'SEATED' }, { status: 'BOOKED', reservationAt: { gte: minutes(-15) } }],
    });
  });

  it('clamps the grace to the allowed range', () => {
    expect(liveReservationWhere(NOW, 500)).toEqual({
      OR: [{ status: 'SEATED' }, { status: 'BOOKED', reservationAt: { gte: minutes(-60) } }],
    });
  });
});

describe('holdingReservationWhere', () => {
  it('bounds BOOKED rows to the hold window: grace before now, lead time after', () => {
    expect(holdingReservationWhere(NOW, 10)).toEqual({
      OR: [
        { status: 'SEATED' },
        { status: 'BOOKED', reservationAt: { gte: minutes(-10), lte: minutes(90) } },
      ],
    });
  });
});
