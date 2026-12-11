import type { PrismaService } from '../common/database/prisma.service';
import { reconcileTableStatus, setTableLifecycleStatus } from '../common/database/table-lifecycle';
import { MoveConflictError, type MoveWrite, TableMovesRepository } from './table-moves.repository';

jest.mock('../common/database/table-lifecycle', () => ({
  setTableLifecycleStatus: jest.fn().mockResolvedValue(undefined),
  reconcileTableStatus: jest.fn().mockResolvedValue(undefined),
  reconcileTableStatuses: jest.fn().mockResolvedValue(undefined),
}));

const restaurantId = 'r1';
const FROM = 'a-from';
const TO = 'b-to';

function table(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    tableNumber: id === FROM ? 'T4' : 'T9',
    capacity: 4,
    isActive: true,
    captainUserId: null,
    section: { id: 's1', name: 'Main hall', sortOrder: 0 },
    currentStatus: { code: 'AVAILABLE', name: 'Available' },
    captain: null,
    ...overrides,
  };
}

function setup(options: {
  reservation?: boolean;
  order?: { items: number } | null;
  session?: { guests: number; reservationId?: string | null } | null;
}) {
  const reservation = options.reservation
    ? {
        id: 'res1',
        tableId: FROM,
        captainUserId: 'meera',
        status: 'SEATED',
        partySize: 4,
        reservationAt: new Date(),
        updatedAt: new Date(),
        guest: { guestName: 'Sharma' },
        captain: { id: 'meera', name: 'Meera' },
      }
    : null;
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    reservation: {
      findFirst: jest.fn().mockResolvedValue(reservation),
      update: jest.fn().mockResolvedValue({}),
    },
    restaurantTable: {
      findFirst: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(table(where.id)),
      ),
      findFirstOrThrow: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(table(where.id)),
      ),
      update: jest.fn().mockResolvedValue({}),
    },
    order: {
      findFirst: jest.fn().mockResolvedValue(
        options.order
          ? {
              id: 'o1',
              reservationId: reservation?.id ?? null,
              guestCount: 4,
              openedAt: new Date(),
              _count: { items: options.order.items },
            }
          : null,
      ),
      update: jest.fn().mockResolvedValue({}),
    },
    qrSession: {
      findFirst: jest.fn().mockResolvedValue(
        options.session
          ? {
              id: 'qs1',
              reservationId: options.session.reservationId ?? null,
              _count: { guests: options.session.guests, rounds: 1 },
            }
          : null,
      ),
      update: jest.fn().mockResolvedValue({}),
    },
    qrRound: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    qrAlert: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    tableMoveLog: { create: jest.fn().mockResolvedValue({ id: 'log' }) },
  };
  const prisma = {
    $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) => run(tx)),
  } as unknown as PrismaService;
  return { repository: new TableMovesRepository(prisma), tx };
}

const write = (overrides: Partial<MoveWrite> = {}): MoveWrite => ({
  toTableId: TO,
  captainUserId: 'anil',
  assignTableCaptain: false,
  previousCaptainUserId: 'meera',
  actorUserId: 'manager',
  reason: 'Noise',
  now: new Date('2026-12-07T14:00:00Z'),
  ...overrides,
});

describe('TableMovesRepository.moveSeated', () => {
  beforeEach(() => jest.clearAllMocks());

  it('carries the reservation, active order and QR session to the new table in one transaction', async () => {
    const { repository, tx } = setup({
      reservation: true,
      order: { items: 3 },
      session: { guests: 3, reservationId: 'res1' },
    });
    const check = jest.fn().mockResolvedValue(undefined);

    const result = await repository.moveSeated(restaurantId, FROM, write(), check);

    expect(check).toHaveBeenCalledTimes(1);
    expect(tx.reservation.update).toHaveBeenCalledWith({
      where: { id: 'res1', restaurantId },
      data: { tableId: TO, captainUserId: 'anil' },
    });
    // KOTs and the bill hang off the order, so moving the order moves them.
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1', restaurantId },
      data: { tableId: TO },
    });
    expect(tx.qrSession.update).toHaveBeenCalledWith({
      where: { id: 'qs1' },
      data: { tableId: TO },
    });
    expect(tx.qrRound.updateMany).toHaveBeenCalledWith({
      where: { restaurantId, sessionId: 'qs1' },
      data: { tableId: TO },
    });
    // Waiting rounds follow the new captain.
    expect(tx.qrRound.updateMany).toHaveBeenCalledWith({
      where: {
        restaurantId,
        sessionId: 'qs1',
        status: 'AWAITING_APPROVAL',
        ownerCaptainUserId: { not: 'anil' },
      },
      data: expect.objectContaining({ ownerCaptainUserId: 'anil', reassignedFromUserId: 'meera' }),
    });
    expect(tx.tableMoveLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reservationId: 'res1',
        orderId: 'o1',
        qrSessionId: 'qs1',
        fromTableId: FROM,
        toTableId: TO,
        fromCaptainUserId: 'meera',
        toCaptainUserId: 'anil',
        actorUserId: 'manager',
        reason: 'Noise',
      }),
    });
    expect(result.sessionIds).toEqual(['qs1']);
    expect(result.qrGuestsMoved).toBe(3);
  });

  it.each([null, 'res2'])(
    'keeps the seated party separate from QR visit for %s',
    async (reservationId) => {
      const { repository, tx } = setup({
        reservation: true,
        order: { items: 3 },
        session: { guests: 2, reservationId },
      });

      await expect(
        repository.moveSeated(restaurantId, FROM, write(), jest.fn()),
      ).rejects.toMatchObject({
        kind: 'unconfirmed-qr-party',
      });
      expect(tx.reservation.update).not.toHaveBeenCalled();
      expect(tx.order.update).not.toHaveBeenCalled();
      expect(tx.qrSession.update).not.toHaveBeenCalled();
      expect(tx.tableMoveLog.create).not.toHaveBeenCalled();
    },
  );

  it('marks the old table Needs cleaning once an order has items, and the new one Occupied', async () => {
    const { repository, tx } = setup({ reservation: true, order: { items: 2 }, session: null });
    await repository.moveSeated(restaurantId, FROM, write(), jest.fn());
    expect(setTableLifecycleStatus).toHaveBeenCalledWith(
      tx,
      restaurantId,
      FROM,
      'NEEDS_CLEANING',
      'manager',
    );
    expect(setTableLifecycleStatus).toHaveBeenCalledWith(
      tx,
      restaurantId,
      TO,
      'OCCUPIED',
      'manager',
    );
    expect(reconcileTableStatus).not.toHaveBeenCalled();
  });

  it('treats a joined guest phone as use of the table, even with no rounds sent', async () => {
    const { repository, tx } = setup({ reservation: false, order: null, session: { guests: 1 } });
    await repository.moveSeated(restaurantId, FROM, write(), jest.fn());
    expect(setTableLifecycleStatus).toHaveBeenCalledWith(
      tx,
      restaurantId,
      FROM,
      'NEEDS_CLEANING',
      'manager',
    );
  });

  it('frees the old table when nothing was ordered there, letting a near booking reserve it', async () => {
    const { repository, tx } = setup({ reservation: true, order: null, session: null });
    await repository.moveSeated(restaurantId, FROM, write(), jest.fn());
    expect(setTableLifecycleStatus).toHaveBeenCalledWith(
      tx,
      restaurantId,
      FROM,
      'AVAILABLE',
      'manager',
    );
    expect(reconcileTableStatus).toHaveBeenCalledWith(tx, restaurantId, FROM);
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.qrSession.update).not.toHaveBeenCalled();
  });

  it('an empty order does not count as started', async () => {
    const { repository, tx } = setup({ reservation: true, order: { items: 0 }, session: null });
    await repository.moveSeated(restaurantId, FROM, write(), jest.fn());
    expect(setTableLifecycleStatus).toHaveBeenCalledWith(
      tx,
      restaurantId,
      FROM,
      'AVAILABLE',
      'manager',
    );
    expect(tx.order.update).toHaveBeenCalled();
  });

  it('gives a captainless destination table to the party captain', async () => {
    const { repository, tx } = setup({ reservation: true, order: null, session: null });
    await repository.moveSeated(
      restaurantId,
      FROM,
      write({ captainUserId: 'meera', assignTableCaptain: true }),
      jest.fn(),
    );
    expect(tx.restaurantTable.update).toHaveBeenCalledWith({
      where: { id: TO, restaurantId },
      data: { captainUserId: 'meera' },
    });
  });

  it('locks the tables in id order so concurrent moves serialize', async () => {
    const { repository, tx } = setup({ reservation: true, order: null, session: null });
    await repository.moveSeated(restaurantId, FROM, write(), jest.fn());
    // reservation lock, then a-from, then b-to
    const lockedIds = tx.$queryRaw.mock.calls.map((call: unknown[]) => call[1]);
    expect(lockedIds.slice(0, 3)).toEqual(['res1', FROM, TO]);
  });

  it('writes nothing when the destination check fails', async () => {
    const { repository, tx } = setup({ reservation: true, order: { items: 1 }, session: null });
    const check = jest.fn().mockRejectedValue(new Error('busy'));
    await expect(repository.moveSeated(restaurantId, FROM, write(), check)).rejects.toThrow('busy');
    expect(tx.reservation.update).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.tableMoveLog.create).not.toHaveBeenCalled();
  });

  it('refuses when nobody is on the table any more', async () => {
    const { repository } = setup({ reservation: false, order: null, session: null });
    await expect(
      repository.moveSeated(restaurantId, FROM, write(), jest.fn()),
    ).rejects.toBeInstanceOf(MoveConflictError);
  });
});
