import { Prisma } from '@rms/db';

import type { PrismaService } from '../common/database/prisma.service';
import {
  type ApproveEdits,
  type QrPartyResolution,
  QrStaffRepository,
} from './qr-staff.repository';

jest.mock('../common/database/kot-tickets', () => ({
  createKotTickets: jest.fn().mockResolvedValue([{ id: 'kot-1' }]),
  groupByDestination: jest.fn().mockReturnValue([]),
}));
jest.mock('../common/database/table-lifecycle', () => ({
  setTableLifecycleStatus: jest.fn().mockResolvedValue(undefined),
}));

const RESTAURANT = 'r1';
const T7 = 't7';
const T12 = 't12';
const PARTY_B = 'res-party-b';

type Options = {
  seated: string[];
  /** The party the QR visit is already claimed by. */
  claimedBy?: string | null;
  existingOrder?: { id: string; reservationId: string | null } | null;
  sessionOrderId?: string | null;
  target?: { status: string; busy?: boolean };
};

/** A fake transaction for approving Party A's QR round at Table 7. */
function fakeTx(options: Options) {
  const sql: string[] = [];
  const findFirstOrder = jest.fn().mockResolvedValue(options.existingOrder ?? null);
  const tx = {
    $queryRaw: jest.fn((strings: TemplateStringsArray) => {
      const query = strings.join('?');
      sql.push(query);
      return Promise.resolve(query.includes('round_number') ? [{ tableId: T7 }] : []);
    }),
    qrRoundItem: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'line-1',
          quantity: 2,
          requestedQuantity: 2,
          unitPrice: new Prisma.Decimal(150),
          specialInstructions: null,
          menuItemId: 'starter',
          menuItem: {
            id: 'starter',
            name: 'Paneer Tikka',
            itemType: 'FOOD',
            category: { taxClass: 'GST', servingGroup: 2 },
            recipeRequired: false,
            recipeItems: [],
          },
        },
      ]),
      update: jest.fn(),
    },
    reservation: {
      findMany: jest.fn((args: { select: Record<string, unknown> }) =>
        Promise.resolve(
          'guest' in args.select
            ? [
                {
                  id: PARTY_B,
                  partySize: 2,
                  guest: { guestName: 'Asha', phoneNumber: '9457536532' },
                },
              ]
            : (options.target && sql.some((s) => s.includes('FROM restaurant_tables'))
                ? []
                : options.seated
              ).map((id) => ({ id })),
        ),
      ),
      findFirst: jest.fn().mockResolvedValue(options.target?.busy ? { id: 'x' } : null),
    },
    qrGuest: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ displayName: 'Ravi', guest: { phoneNumber: '9000000000' } }]),
    },
    qrSession: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        orderId: options.sessionOrderId ?? null,
        reservationId: options.claimedBy ?? null,
      }),
      findFirst: jest.fn((args: { where: { id?: string } }) =>
        Promise.resolve(args.where.id ? { orderId: options.sessionOrderId ?? null } : null),
      ),
      update: jest.fn(),
    },
    qrRound: {
      findFirst: jest.fn().mockResolvedValue({ tableId: T7, sessionId: 'session-a' }),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    qrAlert: { updateMany: jest.fn() },
    restaurantTable: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ currentStatus: { code: options.target?.status ?? 'AVAILABLE' } }),
    },
    order: {
      findFirst: findFirstOrder,
      create: jest.fn().mockResolvedValue({ id: 'new-order', reservationId: null }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn(),
    },
    bill: { findFirst: jest.fn().mockResolvedValue(null) },
    restaurant: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ timezone: 'Asia/Kolkata', dayClosingCutoffMinute: 240 }),
    },
    dayClosing: { findFirst: jest.fn().mockResolvedValue(null) },
    orderItem: { create: jest.fn().mockResolvedValue({ id: 'item-1' }) },
  };
  return { tx, sql };
}

async function approve(
  tx: unknown,
  partyResolution?: QrPartyResolution,
  edits: ApproveEdits = new Map(),
) {
  const repository = new QrStaffRepository({
    $transaction: (run: (tx: unknown) => unknown) => run(tx),
  } as PrismaService);
  jest
    .spyOn(
      repository as unknown as { resolveRoundAlerts: () => Promise<void> },
      'resolveRoundAlerts',
    )
    .mockResolvedValue(undefined);
  return repository.withLockedRound(
    RESTAURANT,
    'round-1',
    ({ tx, seatedIds }) =>
      repository.approveRound(tx, {
        restaurantId: RESTAURANT,
        roundId: 'round-1',
        sessionId: 'session-a',
        tableId: T7,
        seatedIds,
        approverUserId: 'captain',
        edits,
        note: null,
        now: new Date('2026-12-04T19:00:00Z'),
        ...(partyResolution && { partyResolution }),
      }),
    partyResolution?.kind === 'move' ? { moveToTableId: partyResolution.tableId } : {},
  );
}

const createdWith = (reservationId: string | null) =>
  expect.objectContaining({ data: expect.objectContaining({ reservationId }) });

describe('QrStaffRepository.approveRound · whose visit is it', () => {
  it('puts a round from the seated party’s own QR visit on their bill', async () => {
    const { tx } = fakeTx({ seated: [PARTY_B], claimedBy: PARTY_B });
    await expect(approve(tx)).resolves.toMatchObject({ kind: 'approved', tableId: T7 });
    expect(tx.order.create).toHaveBeenCalledWith(createdWith(PARTY_B));
  });

  it('locks the seated parties before the table and the table before the round', async () => {
    const { tx, sql } = fakeTx({ seated: [PARTY_B], claimedBy: PARTY_B });
    await approve(tx);
    const reservationLock = sql.findIndex((text) => text.includes('FROM reservations'));
    const tableLock = sql.findIndex((text) => text.includes('FROM restaurant_tables'));
    expect(reservationLock).toBeGreaterThanOrEqual(0);
    expect(reservationLock).toBeLessThan(tableLock);
    expect(tableLock).toBeLessThan(sql.findIndex((text) => text.includes('FROM qr_rounds')));
  });

  it('opens an unlinked bill when nobody has been seated yet (QR before the host)', async () => {
    const { tx } = fakeTx({ seated: [] });
    await approve(tx);
    expect(tx.order.create).toHaveBeenCalledWith(createdWith(null));
  });

  it('blocks Party A’s round when Party B was seated after A started ordering', async () => {
    const { tx } = fakeTx({
      seated: [PARTY_B],
      existingOrder: { id: 'order-b', reservationId: PARTY_B },
    });
    await expect(approve(tx)).resolves.toEqual({
      kind: 'other-party',
      seatedParties: [
        { reservationId: PARTY_B, guestName: 'Asha', phoneNumber: '9457536532', partySize: 2 },
      ],
      qrGuests: [{ displayName: 'Ravi', phoneNumber: '9000000000' }],
    });
    expect(tx.order.create).not.toHaveBeenCalled();
    expect(tx.orderItem.create).not.toHaveBeenCalled();
  });

  it('adds the round to Party B’s bill when the captain confirms it is the same party', async () => {
    const { tx } = fakeTx({
      seated: [PARTY_B],
      existingOrder: { id: 'order-b', reservationId: PARTY_B },
    });
    await expect(
      approve(tx, { kind: 'same-party', reservationId: PARTY_B }),
    ).resolves.toMatchObject({
      kind: 'approved',
      orderId: 'order-b',
    });
    expect(tx.qrSession.update).toHaveBeenCalledWith({
      where: { id: 'session-a' },
      data: { orderId: 'order-b', reservationId: PARTY_B },
    });
  });

  it('returns a fresh conflict when the seated party changed before the captain confirmed', async () => {
    // The captain saw Party B, but B left and Party C was seated before they tapped "same party".
    const { tx } = fakeTx({ seated: ['res-party-c'] });
    await expect(
      approve(tx, { kind: 'same-party', reservationId: PARTY_B }),
    ).resolves.toMatchObject({ kind: 'other-party' });
    expect(tx.order.create).not.toHaveBeenCalled();
    expect(tx.qrSession.update).not.toHaveBeenCalled();
  });

  it('cannot confirm "same party" when two parties are seated at the table', async () => {
    const { tx } = fakeTx({ seated: [PARTY_B, 'res-other'] });
    await expect(
      approve(tx, { kind: 'same-party', reservationId: PARTY_B }),
    ).resolves.toMatchObject({ kind: 'other-party' });
  });

  it('moves Party A to another table and approves on its own bill there', async () => {
    const { tx, sql } = fakeTx({ seated: [PARTY_B], target: { status: 'AVAILABLE' } });
    await expect(approve(tx, { kind: 'move', tableId: T12 })).resolves.toMatchObject({
      kind: 'approved',
      tableId: T12,
    });
    expect(tx.qrSession.update).toHaveBeenCalledWith({
      where: { id: 'session-a' },
      data: { tableId: T12, reservationId: null },
    });
    expect(tx.qrRound.updateMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-a' },
      data: { tableId: T12 },
    });
    const sessionLock = sql.findIndex((query) => query.includes('FROM qr_sessions'));
    expect(
      sql.slice(0, sessionLock).filter((query) => query.includes('FROM restaurant_tables')),
    ).toHaveLength(2);
    expect(sql[sessionLock + 1]).toMatch(/FROM qr_rounds.*ORDER BY id FOR UPDATE/);
    expect(tx.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tableId: T12, reservationId: null }),
      }),
    );
  });

  it('refuses to move Party A onto a table that is not free', async () => {
    const { tx } = fakeTx({ seated: [PARTY_B], target: { status: 'AVAILABLE', busy: true } });
    await expect(approve(tx, { kind: 'move', tableId: T12 })).resolves.toEqual({
      kind: 'move-target-unavailable',
    });
    expect(tx.qrSession.update).not.toHaveBeenCalled();
  });

  it('refuses to move a QR visit that already has items on a bill', async () => {
    const { tx } = fakeTx({
      seated: [PARTY_B],
      sessionOrderId: 'order-a',
      target: { status: 'AVAILABLE' },
    });
    await expect(approve(tx, { kind: 'move', tableId: T12 })).resolves.toEqual({
      kind: 'move-session-has-order',
    });
  });
});

describe('QrStaffRepository.approveRound · serving groups (REST-182)', () => {
  const orderLine = (data: Record<string, unknown>) =>
    expect.objectContaining({ data: expect.objectContaining(data) });

  it('uses the category’s usual group unless the captain chose one', async () => {
    const usual = fakeTx({ seated: [] });
    await approve(usual.tx);
    expect(usual.tx.orderItem.create).toHaveBeenCalledWith(orderLine({ servingGroup: 2 }));

    const chosen = fakeTx({ seated: [] });
    await approve(
      chosen.tx,
      undefined,
      new Map([['line-1', { outOfStock: false, servingGroup: 3 }]]),
    );
    expect(chosen.tx.orderItem.create).toHaveBeenCalledWith(
      orderLine({ servingGroup: 3, quantity: 2 }),
    );
    // Only the group changed, so the guest isn't told their order was edited.
    expect(chosen.tx.qrRound.update).toHaveBeenCalledWith(orderLine({ editLog: Prisma.JsonNull }));
  });
});

describe('QrStaffRepository bill requests', () => {
  const finishedOrder = { NOT: { order: { is: { status: 'COMPLETED' } } } };

  function setup() {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      restaurantTable: { findMany: jest.fn().mockResolvedValue([]) },
      qrRound: { findMany: jest.fn().mockResolvedValue([]) },
      qrSession: { findMany },
      $transaction: jest.fn((queries: Promise<unknown>[]) => Promise.all(queries)),
    };
    return { repository: new QrStaffRepository(prisma as unknown as PrismaService), findMany };
  }

  it('drops "Bill requested" from the floor once the visit’s order is paid', async () => {
    const { repository, findMany } = setup();
    await repository.floor('r1');
    expect(findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        restaurantId: 'r1',
        status: 'OPEN',
        billRequestedAt: { not: null },
        ...finishedOrder,
      }),
      select: { tableId: true },
    });
  });

  it('keeps paid visits off the QR orders bill queue', async () => {
    const { repository, findMany } = setup();
    await repository.findBillRequests('r1', null);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining(finishedOrder) }),
    );
  });
});
