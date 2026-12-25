import type { PrismaService } from '../common/database/prisma.service';
import {
  lockTables,
  reconcileTableStatus,
  reconcileTableStatuses,
} from '../common/database/table-lifecycle';
import type { GuestsRepository } from './guests/guests.repository';
import { ReservationsRepository } from './reservations.repository';

jest.mock('../common/database/table-lifecycle', () => ({
  setTableLifecycleStatus: jest.fn().mockResolvedValue(undefined),
  reconcileTableStatus: jest.fn().mockResolvedValue(undefined),
  reconcileTableStatuses: jest.fn().mockResolvedValue(undefined),
  lockTables: jest.fn().mockResolvedValue(undefined),
  linkMergedTables: jest.fn().mockResolvedValue(undefined),
  releaseMergedTables: jest.fn().mockResolvedValue([]),
}));

const RESTAURANT = 'r1';
const NOW = new Date('2026-12-09T09:00:00.000Z');
const minutes = (count: number): Date => new Date(NOW.getTime() + count * 60_000);

type Row = {
  id: string;
  tableId: string | null;
  status: string;
  reservationAt: Date;
  guestId: string;
  secondaryTables?: { table: { id: string } }[];
};

function setup(row: Row | null, options: { activeOrder?: boolean } = {}) {
  let current = row ? { ...row } : null;
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    reservation: {
      findFirst: jest.fn(() => Promise.resolve(current && { ...current })),
      findFirstOrThrow: jest.fn(() => Promise.resolve({ ...current, reread: true })),
      update: jest.fn(({ data }: { data: Partial<Row> }) => {
        current = { ...current!, ...data };
        return Promise.resolve({ ...current });
      }),
      create: jest.fn(({ data }: { data: Row }) => {
        current = { ...data, id: 'new' };
        return Promise.resolve({ ...current });
      }),
    },
    order: {
      findFirst: jest.fn().mockResolvedValue(options.activeOrder ? { id: 'o1' } : null),
    },
    restaurantTable: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const prisma = {
    $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) => run(tx)),
  };
  const guests = {
    findOrCreate: jest.fn().mockResolvedValue({ id: 'g1' }),
    updateIn: jest.fn().mockResolvedValue(undefined),
  };
  const repository = new ReservationsRepository(
    prisma as unknown as PrismaService,
    guests as unknown as GuestsRepository,
  );
  return { repository, tx };
}

const booked = (overrides: Partial<Row> = {}): Row => ({
  id: 'res1',
  tableId: 't3',
  status: 'BOOKED',
  reservationAt: minutes(-5),
  guestId: 'g1',
  secondaryTables: [],
  ...overrides,
});

beforeEach(() => {
  jest.mocked(reconcileTableStatus).mockClear();
  jest.mocked(reconcileTableStatuses).mockClear();
});

/** Every table reconciled by the edit, as one list per reconcile call. */
const reconciledBatches = (): unknown[] => jest.mocked(reconcileTableStatuses).mock.calls;

describe('ReservationsRepository.markNoShow (REST-143)', () => {
  it('locks the row, marks a late BOOKED guest NO_SHOW, keeps the table id and frees the table', async () => {
    const { repository, tx } = setup(booked());
    const result = await repository.markNoShow(RESTAURANT, 'res1', NOW);

    expect(result.outcome).toBe('marked');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2); // Reservation lock, then table lock.
    expect(tx.reservation.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'NO_SHOW' } }),
    );
    expect(reconcileTableStatus).toHaveBeenCalledWith(tx, RESTAURANT, 't3');
    // The response is re-read after the table was reconciled.
    expect(result).toMatchObject({
      reservation: { reread: true, status: 'NO_SHOW', tableId: 't3' },
    });
  });

  it('allows it exactly at the booking time', async () => {
    const { repository } = setup(booked({ reservationAt: NOW }));
    await expect(repository.markNoShow(RESTAURANT, 'res1', NOW)).resolves.toMatchObject({
      outcome: 'marked',
    });
  });

  it('works for a booking without a table, without reconciling anything', async () => {
    const { repository, tx } = setup(booked({ tableId: null }));
    await expect(repository.markNoShow(RESTAURANT, 'res1', NOW)).resolves.toMatchObject({
      outcome: 'marked',
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(reconcileTableStatus).not.toHaveBeenCalled();
  });

  it('refuses a booking whose time has not come yet', async () => {
    const { repository, tx } = setup(booked({ reservationAt: minutes(1) }));
    await expect(repository.markNoShow(RESTAURANT, 'res1', NOW)).resolves.toEqual({
      outcome: 'not-due',
    });
    expect(tx.reservation.update).not.toHaveBeenCalled();
  });

  it.each(['SEATED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'])(
    'refuses a %s reservation',
    async (status) => {
      const { repository, tx } = setup(booked({ status }));
      await expect(repository.markNoShow(RESTAURANT, 'res1', NOW)).resolves.toEqual({
        outcome: 'not-booked',
      });
      expect(tx.reservation.update).not.toHaveBeenCalled();
      expect(reconcileTableStatus).not.toHaveBeenCalled();
    },
  );

  it('refuses a booking with an active order (the party is being served)', async () => {
    const { repository, tx } = setup(booked(), { activeOrder: true });
    await expect(repository.markNoShow(RESTAURANT, 'res1', NOW)).resolves.toEqual({
      outcome: 'active-order',
    });
    expect(tx.reservation.update).not.toHaveBeenCalled();
  });

  it('reports a reservation from another restaurant or unknown id as not found', async () => {
    const { repository } = setup(null);
    await expect(repository.markNoShow(RESTAURANT, 'nope', NOW)).resolves.toEqual({
      outcome: 'not-found',
    });
  });
});

describe('ReservationsRepository booking writes reconcile the table immediately (REST-143)', () => {
  const details = {
    guestName: 'Asha',
    phoneNumber: '9876543210',
    partySize: 2,
    notes: null,
    reservationAt: minutes(2),
    secondaryTableIds: [],
  };

  it('reconciles the booked table in the same transaction and returns the fresh row', async () => {
    const { repository, tx } = setup(null);
    const created = await repository.createBooking(
      RESTAURANT,
      'u1',
      { ...details, tableId: 't3' },
      () =>
        Promise.resolve({
          captainUserId: null,
          phoneVerifiedAt: null,
          phoneApprovedByUserId: null,
        }),
    );
    expect(reconcileTableStatus).toHaveBeenCalledWith(tx, RESTAURANT, 't3');
    expect(created).toMatchObject({ reread: true });
  });

  it('does not reconcile anything for a booking without a table', async () => {
    const { repository } = setup(null);
    await repository.createBooking(RESTAURANT, 'u1', { ...details, tableId: null }, () =>
      Promise.resolve({ captainUserId: null, phoneVerifiedAt: null, phoneApprovedByUserId: null }),
    );
    expect(reconcileTableStatus).not.toHaveBeenCalled();
  });

  it('reconciles both tables once, in one batch, when a booking moves to another table', async () => {
    const { repository, tx } = setup(booked({ reservationAt: minutes(30) }));
    await repository.withLockedReservation(
      RESTAURANT,
      'res1',
      (context) => context.update({ tableId: 't9', captainUserId: null }),
      ['t9'],
    );
    // REST-142 + REST-143 combined: a single reconcile pass, never one per PR.
    expect(reconciledBatches()).toEqual([[tx, RESTAURANT, ['t3', 't9']]]);
    expect(reconcileTableStatus).not.toHaveBeenCalled();
  });

  it('locks a destination table that was not locked up front before reconciling it', async () => {
    const { repository, tx } = setup(booked({ reservationAt: minutes(30) }));
    await repository.withLockedReservation(RESTAURANT, 'res1', (context) =>
      context.update({ tableId: 't9', captainUserId: null }),
    );
    expect(lockTables).toHaveBeenCalledWith(tx, RESTAURANT, expect.arrayContaining(['t9']));
    expect(reconciledBatches()).toEqual([[tx, RESTAURANT, ['t3', 't9']]]);
  });

  it('reconciles the old table when its booking is unassigned', async () => {
    const { repository, tx } = setup(booked({ reservationAt: minutes(30) }));
    await repository.withLockedReservation(
      RESTAURANT,
      'res1',
      (context) => context.update({ tableId: null, captainUserId: null }),
      [],
    );
    expect(reconciledBatches()).toEqual([[tx, RESTAURANT, ['t3']]]);
  });

  it('reconciles the table when the booking time changes (e.g. moved out of the hold window)', async () => {
    const { repository, tx } = setup(booked({ reservationAt: minutes(30) }));
    const updated = await repository.withLockedReservation(RESTAURANT, 'res1', (context) =>
      context.update({ reservationAt: minutes(300) }),
    );
    expect(reconciledBatches()).toEqual([[tx, RESTAURANT, ['t3']]]);
    expect(updated).toMatchObject({ reread: true });
  });

  it('leaves table statuses alone for edits that cannot change the hold (notes, party size)', async () => {
    const { repository } = setup(booked({ reservationAt: minutes(30) }));
    await repository.withLockedReservation(RESTAURANT, 'res1', (context) =>
      context.update({ notes: 'Window seat', partySize: 3 }),
    );
    expect(reconcileTableStatuses).not.toHaveBeenCalled();
  });

  it('does not reconcile when the edit is rejected', async () => {
    const { repository } = setup(booked());
    await expect(
      repository.withLockedReservation(RESTAURANT, 'res1', () => Promise.reject(new Error('409'))),
    ).rejects.toThrow('409');
    expect(reconcileTableStatuses).not.toHaveBeenCalled();
  });
});
