import { BadRequestException, NotFoundException } from '@nestjs/common';
import { tableBoardResponseSchema } from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { TablesRepository } from './tables.repository';
import { TablesService } from './tables.service';

function actor(overrides: Partial<Actor>): Actor {
  return {
    userId: 'u1',
    restaurantId: 'r1',
    roleId: 'role1',
    role: 'Custom',
    isOwner: false,
    permissions: [Permission.FLOOR_READ],
    emailVerifiedAt: null,
    features: [],
    subscription: null,
    ...overrides,
  };
}

function setup() {
  const findActiveBoard = jest.fn().mockResolvedValue([]);
  const repository = {
    reconcileStatuses: jest.fn().mockResolvedValue(undefined),
    findActiveBoard,
  } as unknown as TablesRepository;
  const qrRealtime = { publish: jest.fn() } as unknown as QrRealtimePublisher;
  return { service: new TablesService(repository, qrRealtime), findActiveBoard };
}

describe('TablesService.board', () => {
  const asOf = new Date('2026-12-09T06:30:00.000Z');
  const MINUTE = 60_000;

  function reservation(id: string, offsetMs: number, status: 'BOOKED' | 'SEATED' = 'BOOKED') {
    return {
      id,
      reservationAt: new Date(asOf.getTime() + offsetMs),
      partySize: 3,
      status,
      guest: { id: `guest-${id}`, guestName: id, phoneNumber: '5550100' },
      notes: null,
      secondaryTables: [],
    };
  }

  async function boardTable(
    code: string,
    reservations: ReturnType<typeof reservation>[],
    graceMinutes = 15,
  ) {
    const findActiveBoard = jest.fn().mockResolvedValue([
      {
        id: 't7',
        tableNumber: 'T7',
        capacity: 4,
        isActive: true,
        currentStatus: { id: code, code, name: code },
        orders: [],
        restaurant: { reservationGraceMinutes: graceMinutes },
        mergedIntoTableId: null,
        mergedTables: [],
        mergedInto: null,
        reservationTables: [],
        reservations,
        statusChangedAt: asOf,
        createdAt: asOf,
        updatedAt: asOf,
      },
    ]);
    const repository = {
      reconcileStatuses: jest.fn().mockResolvedValue(asOf),
      findActiveBoard,
    } as unknown as TablesRepository;
    const service = new TablesService(repository, {} as QrRealtimePublisher);
    const board = await service.board(actor({}));
    return { table: board.data[0], findActiveBoard };
  }

  const activeReservation = async (
    code: string,
    reservations: ReturnType<typeof reservation>[],
    graceMinutes?: number,
  ) => (await boardTable(code, reservations, graceMinutes)).table?.activeReservation;

  // REST-144: an Available table must not show another guest's details.
  it('shows no guest for a booking further ahead than the hold lead time', async () => {
    await expect(
      activeReservation('AVAILABLE', [reservation('QA Bob', 180 * MINUTE)]),
    ).resolves.toBeNull();
  });

  it('shows no guest for a booking past the late-arrival grace (an unmarked no-show)', async () => {
    await expect(
      activeReservation('AVAILABLE', [reservation('Stale', -16 * MINUTE)]),
    ).resolves.toBeNull();
  });

  it.each([
    [0, 'At start'],
    [90 * MINUTE, 'At lead edge'],
    [-15 * MINUTE, 'At grace edge'],
  ])('returns the holding booking at offset %i', async (offset, id) => {
    await expect(
      activeReservation('RESERVED', [reservation('Stale', -16 * MINUTE), reservation(id, offset)]),
    ).resolves.toMatchObject({ id });
  });

  it('ignores bookings just outside the inclusive hold window', async () => {
    await expect(
      activeReservation('RESERVED', [
        reservation('Stale', -15 * MINUTE - 1),
        reservation('Later', 90 * MINUTE + 1),
      ]),
    ).resolves.toBeNull();
  });

  it('keeps a late guest on the table through the grace and says when the hold ends', async () => {
    await expect(
      activeReservation('RESERVED', [reservation('Late', -10 * MINUTE)]),
    ).resolves.toMatchObject({
      id: 'Late',
      status: 'BOOKED',
      holdUntil: new Date(asOf.getTime() + 5 * MINUTE).toISOString(),
    });
  });

  it('follows the restaurant grace setting', async () => {
    await expect(
      activeReservation('RESERVED', [reservation('Late', -20 * MINUTE)], 30),
    ).resolves.toMatchObject({ id: 'Late' });
    await expect(
      activeReservation('RESERVED', [reservation('Late', -20 * MINUTE)], 15),
    ).resolves.toBeNull();
  });

  it('shows the guest expected next, not the earliest booking on the table', async () => {
    await expect(
      activeReservation('RESERVED', [
        reservation('Stale', -45 * MINUTE),
        reservation('Next', 30 * MINUTE),
        reservation('Tonight', 300 * MINUTE),
      ]),
    ).resolves.toMatchObject({ id: 'Next' });
  });

  it('prefers the seated party over a booking holding the table', async () => {
    await expect(
      activeReservation('OCCUPIED', [
        reservation('Next', 30 * MINUTE),
        reservation('Seated', -60 * MINUTE, 'SEATED'),
      ]),
    ).resolves.toMatchObject({ id: 'Seated', status: 'SEATED', holdUntil: null });
  });

  it('never shows an upcoming booking as the guest at a table occupied by an order', async () => {
    await expect(
      activeReservation('OCCUPIED', [reservation('Next', 30 * MINUTE)]),
    ).resolves.toBeNull();
  });

  it.each(['AVAILABLE', 'NEEDS_CLEANING', 'OUT_OF_SERVICE'])(
    'shows no guest on a %s table, even with a booking in its hold window',
    async (code) => {
      await expect(activeReservation(code, [reservation('Next', 30 * MINUTE)])).resolves.toBeNull();
    },
  );

  it('loads the board as of the sweep time', async () => {
    const { findActiveBoard } = await boardTable('AVAILABLE', []);
    expect(findActiveBoard).toHaveBeenCalledWith('r1', undefined, false, asOf);
  });

  it('limits a captain-eligible caller to their assigned tables', async () => {
    const { service, findActiveBoard } = setup();
    await service.board(
      actor({ permissions: [Permission.FLOOR_READ, Permission.TABLE_BE_CAPTAIN] }),
    );
    expect(findActiveBoard).toHaveBeenCalledWith('r1', 'u1', false, undefined);
  });

  it('opts into unassigned merge members for the captain Floor tab', async () => {
    const { service, findActiveBoard } = setup();
    await service.board(
      actor({ permissions: [Permission.FLOOR_READ, Permission.TABLE_BE_CAPTAIN] }),
      true,
    );
    expect(findActiveBoard).toHaveBeenCalledWith('r1', 'u1', true, undefined);
  });

  it('returns the whole floor to callers without the captain marker', async () => {
    const { service, findActiveBoard } = setup();
    await service.board(actor({}));
    expect(findActiveBoard).toHaveBeenCalledWith('r1', undefined, false, undefined);
  });

  it('does not scope the Owner, whose bypass never grants eligibility markers', async () => {
    const { service, findActiveBoard } = setup();
    await service.board(actor({ isOwner: true, permissions: [] }));
    expect(findActiveBoard).toHaveBeenCalledWith('r1', undefined, false, undefined);
  });
});

describe('TablesService table number uniqueness per section', () => {
  const existing = {
    id: 't1',
    tableNumber: 'T1',
    section: { id: 'indoor', name: 'Indoor' },
    capacity: 4,
    isActive: true,
    captainUserId: null,
    captain: null,
    restaurant: { reservationGraceMinutes: 15 },
    reservations: [],
    qrSessions: [],
    orders: [],
    mergedIntoTableId: null,
    mergedTables: [],
    mergedInto: null,
    reservationTables: [],
    currentStatus: { id: 's1', code: 'AVAILABLE', name: 'Available' },
    statusChangedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  function setupWrites(taken: (sectionId: string, number: string) => boolean) {
    const isTableNumberTaken = jest
      .fn()
      .mockImplementation((_r: string, sectionId: string, number: string) =>
        Promise.resolve(taken(sectionId, number)),
      );
    const create = jest.fn().mockResolvedValue({ ...existing });
    const update = jest.fn().mockResolvedValue({ ...existing });
    const repository = {
      isTableNumberTaken,
      create,
      update,
      findById: jest.fn().mockResolvedValue(existing),
      findSection: jest.fn().mockResolvedValue({ id: 'x', name: 'X' }),
      findDefaultStatus: jest.fn().mockResolvedValue({ id: 's1' }),
      findStatus: jest.fn().mockResolvedValue({ id: 's1' }),
      findActiveStatusByCode: jest.fn().mockResolvedValue({ id: 's1' }),
      findOpenQrSessionIds: jest.fn().mockResolvedValue([]),
    } as unknown as TablesRepository;
    const qrRealtime = { publish: jest.fn() } as unknown as QrRealtimePublisher;
    return {
      service: new TablesService(repository, qrRealtime),
      isTableNumberTaken,
      create,
      update,
    };
  }

  const owner = actor({ isOwner: true, permissions: [] });
  const createInput = { tableNumber: 'T1', capacity: 4, sectionId: 'patio' } as never;

  it('checks availability within the target section on create', async () => {
    const { service, isTableNumberTaken, create } = setupWrites(() => false);
    await service.create(owner, createInput);
    expect(isTableNumberTaken).toHaveBeenCalledWith('r1', 'patio', 'T1', undefined);
    expect(create).toHaveBeenCalled();
  });

  it('rejects a duplicate number in the same section with 409', async () => {
    const { service, create } = setupWrites(() => true);
    await expect(service.create(owner, createInput)).rejects.toThrow(
      'Table number is already in use in this section',
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a rename that collides within the current section', async () => {
    const { service, isTableNumberTaken, update } = setupWrites(() => true);
    await expect(service.update(owner, 't1', { tableNumber: 'T2' } as never)).rejects.toThrow(
      'Table number is already in use in this section',
    );
    expect(isTableNumberTaken).toHaveBeenCalledWith('r1', 'indoor', 'T2', 't1');
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects moving a table to a section that already has the number', async () => {
    const { service, isTableNumberTaken, update } = setupWrites(
      (sectionId, number) => sectionId === 'patio' && number === 'T1',
    );
    await expect(service.update(owner, 't1', { sectionId: 'patio' } as never)).rejects.toThrow(
      'Table number is already in use in this section',
    );
    expect(isTableNumberTaken).toHaveBeenCalledWith('r1', 'patio', 'T1', 't1');
    expect(update).not.toHaveBeenCalled();
  });

  it('allows moving to a section where the number is free', async () => {
    const { service, update } = setupWrites(() => false);
    await service.update(owner, 't1', { sectionId: 'patio' } as never);
    expect(update).toHaveBeenCalled();
  });

  it('skips the check when neither number nor section changes', async () => {
    const { service, isTableNumberTaken } = setupWrites(() => true);
    await service.update(owner, 't1', { capacity: 6 } as never);
    expect(isTableNumberTaken).not.toHaveBeenCalled();
  });
});

describe('TablesService.assignCaptains', () => {
  const captainRole = {
    name: 'Captain',
    isOwner: false,
    permissions: [{ permissionKey: Permission.TABLE_BE_CAPTAIN }],
  };
  const captain = {
    id: 'c1',
    restaurantId: 'r1',
    name: 'Raj K',
    status: 'ACTIVE',
    role: captainRole,
  };

  function record(id: string, captainUserId: string | null) {
    return {
      id,
      tableNumber: id.toUpperCase(),
      section: { id: 'indoor', name: 'Indoor' },
      capacity: 4,
      isActive: true,
      captainUserId,
      captain: captainUserId ? { id: captainUserId, name: 'Raj K', role: captainRole } : null,
      restaurant: { reservationGraceMinutes: 15 },
      reservations: [],
      qrSessions: [],
      orders: [],
      mergedIntoTableId: null,
      mergedTables: [],
      mergedInto: null,
      reservationTables: [],
      currentStatus: { id: 's1', code: 'AVAILABLE', name: 'Available' },
      statusChangedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  function setupBulk(options: {
    candidate?: unknown;
    result?: { appliedIds: string[]; conflictIds: string[] } | null;
    records?: ReturnType<typeof record>[];
  }) {
    const updateCaptainsIfCurrent = jest
      .fn()
      .mockResolvedValue(
        options.result === undefined ? { appliedIds: [], conflictIds: [] } : options.result,
      );
    const findOpenQrSessionIds = jest.fn().mockResolvedValue([]);
    const repository = {
      findCaptainCandidate: jest
        .fn()
        .mockResolvedValue(options.candidate === undefined ? captain : options.candidate),
      updateCaptainsIfCurrent,
      findByIds: jest.fn().mockResolvedValue(options.records ?? []),
      findOpenQrSessionIds,
    } as unknown as TablesRepository;
    const qrRealtime = { publish: jest.fn() } as unknown as QrRealtimePublisher;
    return {
      service: new TablesService(repository, qrRealtime),
      updateCaptainsIfCurrent,
      findOpenQrSessionIds,
    };
  }

  const manager = actor({ permissions: [Permission.TABLE_ASSIGN_CAPTAIN] });
  const input = {
    assignments: [
      {
        captainUserId: 'c1',
        tables: [
          { tableId: 't1', expectedCaptainUserId: null },
          { tableId: 't2', expectedCaptainUserId: null },
        ],
      },
    ],
  };

  it('returns applied tables as updated and changed-elsewhere tables as conflicts', async () => {
    const { service, updateCaptainsIfCurrent, findOpenQrSessionIds } = setupBulk({
      result: { appliedIds: ['t1'], conflictIds: ['t2'] },
      records: [record('t1', 'c1'), record('t2', 'c2')],
    });

    const result = await service.assignCaptains(manager, input);

    expect(updateCaptainsIfCurrent).toHaveBeenCalledWith('r1', input.assignments);
    expect(result.updated.map((t) => t.id)).toEqual(['t1']);
    expect(result.conflicts.map((t) => [t.id, t.captainUserId])).toEqual([['t2', 'c2']]);
    // Only applied tables are announced to QR screens.
    expect(findOpenQrSessionIds).toHaveBeenCalledTimes(1);
    expect(findOpenQrSessionIds).toHaveBeenCalledWith('r1', 't1');
  });

  it('clears captains without an eligibility lookup', async () => {
    const { service, updateCaptainsIfCurrent } = setupBulk({ candidate: null });
    const clear = {
      assignments: [
        { captainUserId: null, tables: [{ tableId: 't1', expectedCaptainUserId: 'c1' }] },
      ],
    };
    await service.assignCaptains(manager, clear);
    expect(updateCaptainsIfCurrent).toHaveBeenCalledWith('r1', clear.assignments);
  });

  it('rejects a captain whose role lacks the captain marker, changing nothing', async () => {
    const { service, updateCaptainsIfCurrent } = setupBulk({
      candidate: { ...captain, role: { ...captainRole, permissions: [] } },
    });
    await expect(service.assignCaptains(manager, input)).rejects.toThrow(BadRequestException);
    expect(updateCaptainsIfCurrent).not.toHaveBeenCalled();
  });

  it('rejects an inactive captain', async () => {
    const { service } = setupBulk({ candidate: { ...captain, status: 'INACTIVE' } });
    await expect(service.assignCaptains(manager, input)).rejects.toThrow(BadRequestException);
  });

  it('rejects an unknown captain with 404', async () => {
    const { service } = setupBulk({ candidate: null });
    await expect(service.assignCaptains(manager, input)).rejects.toThrow('Captain not found');
  });

  it('rejects tables outside the restaurant with 404', async () => {
    const { service } = setupBulk({ result: null });
    await expect(service.assignCaptains(manager, input)).rejects.toThrow(NotFoundException);
  });
});

describe('TablesService.board QR session mapping', () => {
  it('maps open QR session guest details onto activeQrSession', async () => {
    const qrStartedAt = new Date('2026-12-03T11:45:06.252Z');
    const findActiveBoard = jest.fn().mockResolvedValue([
      {
        id: 'ae7eb0c0-433f-4ea1-9f8d-75c383f3e905',
        tableNumber: 'T2',
        restaurant: { reservationGraceMinutes: 15 },
        mergedInto: null,
        mergedTables: [],
        reservationTables: [],
        section: { id: '11111111-1111-4111-8111-111111111111', name: 'Main Hall' },
        capacity: 4,
        isActive: true,
        captainUserId: null,
        captain: null,
        reservations: [],
        qrSessions: [
          {
            id: 'b28f8a67-fd1e-4363-9b27-783b96da620b',
            reservationId: null,
            createdAt: qrStartedAt,
            guests: [
              {
                id: 'e5339ccf-4f9e-44f6-85a6-ab771a08070e',
                displayName: 'Abhishek',
                guest: { phoneNumber: '+916239712997' },
              },
            ],
          },
        ],
        orders: [
          {
            id: '464d11ef-4924-4dba-8e74-99afdc98aefd',
            status: 'SUBMITTED',
            openedAt: qrStartedAt,
            completedAt: null,
            bills: [],
            kots: [],
            _count: { kots: 0 },
          },
        ],
        currentStatus: {
          id: '22222222-2222-4222-8222-222222222222',
          code: 'OCCUPIED',
          name: 'Occupied',
        },
        statusChangedAt: qrStartedAt,
        createdAt: qrStartedAt,
        updatedAt: qrStartedAt,
      },
    ]);
    const repository = {
      reconcileStatuses: jest.fn().mockResolvedValue(undefined),
      findActiveBoard,
    } as unknown as TablesRepository;
    const service = new TablesService(repository, {
      publish: jest.fn(),
    } as unknown as QrRealtimePublisher);

    const board = await service.board(actor({}));
    expect(() => tableBoardResponseSchema.parse(board)).not.toThrow();

    expect(board.data[0]).toMatchObject({
      tableNumber: 'T2',
      openOrderId: '464d11ef-4924-4dba-8e74-99afdc98aefd',
      activeReservation: null,
      activeQrSession: {
        id: 'b28f8a67-fd1e-4363-9b27-783b96da620b',
        reservationId: null,
        startedAt: '2026-12-03T11:45:06.252Z',
        guestCount: 1,
        guests: [
          {
            id: 'e5339ccf-4f9e-44f6-85a6-ab771a08070e',
            displayName: 'Abhishek',
            phoneNumber: '+916239712997',
          },
        ],
      },
    });
  });
});

describe('TablesService.transitionStatus', () => {
  const caller = actor({ permissions: [Permission.TABLE_UPDATE_STATUS] });
  const occupied = { id: 'occupied', code: 'OCCUPIED', name: 'Occupied' };
  const available = { id: 'available', code: 'AVAILABLE', name: 'Available' };
  const cleaning = { id: 'cleaning', code: 'NEEDS_CLEANING', name: 'Needs cleaning' };
  const reserved = { id: 'reserved', code: 'RESERVED', name: 'Reserved' };
  const table = {
    id: 't1',
    tableNumber: 'T1',
    capacity: 4,
    isActive: true,
    section: { id: 'indoor', name: 'Indoor' },
    captainUserId: null,
    captain: null,
    restaurant: { reservationGraceMinutes: 15 },
    reservations: [],
    orders: [],
    mergedIntoTableId: null,
    mergedTables: [],
    mergedInto: null,
    reservationTables: [],
    statusChangedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  function setupTransition(from = occupied, to = available, captainUserId: string | null = null) {
    const findById = jest
      .fn()
      .mockResolvedValueOnce({ ...table, captainUserId, currentStatus: from })
      .mockResolvedValue({ ...table, captainUserId, currentStatus: to });
    const updateStatus = jest.fn().mockResolvedValue('updated');
    const closeOpenQrSessions = jest.fn().mockResolvedValue([]);
    const repository = {
      findById,
      findLifecycleStatus: jest.fn().mockResolvedValue(to),
      updateStatus,
      closeOpenQrSessions,
    } as unknown as TablesRepository;
    const qrRealtime = { publish: jest.fn() } as unknown as QrRealtimePublisher;
    return {
      service: new TablesService(repository, qrRealtime),
      updateStatus,
      closeOpenQrSessions,
    };
  }

  const captain = actor({
    permissions: [Permission.TABLE_UPDATE_STATUS, Permission.TABLE_BE_CAPTAIN],
  });
  const request = { statusCode: 'AVAILABLE', reason: 'Guests left' };

  it.each([null, 'other-captain'])(
    'rejects a captain outside their assignment (%s)',
    async (assignee) => {
      const { service, updateStatus } = setupTransition(occupied, available, assignee);
      await expect(service.transitionStatus(captain, 't1', request)).rejects.toMatchObject({
        status: 403,
      });
      expect(updateStatus).not.toHaveBeenCalled();
    },
  );

  it('allows the assigned captain and checks the assignment again when writing', async () => {
    const { service, updateStatus } = setupTransition(occupied, available, captain.userId);
    await expect(service.transitionStatus(captain, 't1', request)).resolves.toMatchObject({
      canUpdateStatus: true,
      currentStatus: available,
    });
    expect(updateStatus).toHaveBeenCalledWith(
      'r1',
      't1',
      expect.objectContaining({ captainUserId: captain.userId }),
    );
  });

  it('rejects a captain whose assignment changed before the write', async () => {
    const { service, updateStatus } = setupTransition(occupied, available, captain.userId);
    updateStatus.mockResolvedValue('forbidden');
    await expect(service.transitionStatus(captain, 't1', request)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('skips auditing when the target is already current', async () => {
    const { service, updateStatus } = setupTransition(occupied, occupied);
    await expect(
      service.transitionStatus(caller, 't1', { statusCode: 'OCCUPIED', reason: 'Guests arrived' }),
    ).resolves.toMatchObject({ currentStatus: occupied });
    expect(updateStatus).not.toHaveBeenCalled();
  });

  it.each([reserved, occupied])(
    'requires guest intake to move from available to $code',
    async (target) => {
      const { service, updateStatus } = setupTransition(available, target);
      await expect(
        service.transitionStatus(caller, 't1', {
          statusCode: target.code,
          reason: 'Guest arrived',
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(updateStatus).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, '   ', ' no ', 'x'.repeat(256)])(
    'rejects an invalid reason (%s) before writing',
    async (reason) => {
      const { service, updateStatus } = setupTransition(occupied, reserved);
      await expect(
        service.transitionStatus(caller, 't1', { statusCode: 'RESERVED', reason }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(updateStatus).not.toHaveBeenCalled();
    },
  );

  it.each([available, reserved, { id: 'custom', code: 'CUSTOM', name: 'Custom' }])(
    'passes the actor and trimmed reason when moving to $code',
    async (target) => {
      const { service, updateStatus } = setupTransition(occupied, target);
      await expect(
        service.transitionStatus(caller, 't1', {
          statusCode: target.code,
          reason: '  Guests changed plans  ',
        }),
      ).resolves.toMatchObject({ currentStatus: target });
      expect(updateStatus).toHaveBeenCalledWith('r1', 't1', {
        fromStatusId: 'occupied',
        toStatusId: target.id,
        toStatusCode: target.code,
        actorUserId: 'u1',
        reason: 'Guests changed plans',
      });
    },
  );

  it('returns 409 when the status changes concurrently', async () => {
    const { service, updateStatus } = setupTransition();
    updateStatus.mockResolvedValue('stale');
    await expect(
      service.transitionStatus(caller, 't1', { statusCode: 'AVAILABLE', reason: 'Guests left' }),
    ).rejects.toMatchObject({ status: 409, message: 'Table status changed; refresh and retry' });
  });

  it('audits clearing a cleaning table without a reason and closes QR visits', async () => {
    const { service, updateStatus, closeOpenQrSessions } = setupTransition(cleaning);
    await service.transitionStatus(caller, 't1', {
      statusCode: 'AVAILABLE',
    });
    expect(updateStatus).toHaveBeenCalledWith('r1', 't1', {
      fromStatusId: 'cleaning',
      toStatusId: 'available',
      toStatusCode: 'AVAILABLE',
      actorUserId: 'u1',
      reason: null,
    });
    expect(closeOpenQrSessions).toHaveBeenCalledWith('r1', 't1');
  });
});
