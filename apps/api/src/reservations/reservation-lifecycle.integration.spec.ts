import { BadRequestException, ConflictException } from '@nestjs/common';
import { TABLE_STATUS_OPEN_ORDER, TABLE_STATUS_SEATED_RESERVATION } from '@rms/api-contract';
import { SYSTEM_TABLE_STATUSES } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import { PrismaService } from '../common/database/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import { TablesRepository } from '../table/tables.repository';
import { TablesService } from '../table/tables.service';
import { TableMovesRepository } from '../table-moves/table-moves.repository';
import { GuestsRepository } from './guests/guests.repository';
import { ReservationsRepository } from './reservations.repository';
import { ReservationsService } from './reservations.service';
import { WalkInsService } from './walk-ins/walk-ins.service';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

function gate() {
  let open!: () => void;
  const ready = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { ready, open };
}

describeWithPostgres('Reservation lifecycle in PostgreSQL', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const tables = new TablesRepository(prisma);
  const board = new TablesService(tables, {} as QrRealtimePublisher);
  const repository = new ReservationsRepository(prisma, new GuestsRepository(prisma));
  const notify = jest.fn();
  const reservations = new ReservationsService(repository, {
    reservationCreated: notify,
  } as unknown as NotificationsService);

  let actor: Actor;
  let sectionId: string;
  let statuses: Record<string, string>;
  let tableA: string;
  let tableB: string;

  let guestNumber = 0;
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const newBooking = (minutes: number, tableId?: string, guestName = 'Demo Guest 294') => ({
    guestName,
    phoneNumber: `+1555${String(++guestNumber).padStart(7, '0')}`,
    partySize: 3,
    reservationAt: at(minutes).toISOString(),
    tableId,
  });

  const readTable = (id: string) =>
    prisma.restaurantTable.findUniqueOrThrow({
      where: { id },
      include: { currentStatus: true },
    });

  async function manual(tableId: string, from: string, to: string) {
    expect(
      await tables.updateStatus(actor.restaurantId, tableId, {
        fromStatusId: statuses[from],
        toStatusId: statuses[to],
        toStatusCode: to,
        actorUserId: actor.userId,
        reason: 'Staff manually changed status',
      }),
    ).toBe('updated');
  }

  async function createTable(tableNumber: string, code = 'AVAILABLE', isActive = true) {
    const table = await prisma.restaurantTable.create({
      data: {
        restaurantId: actor.restaurantId,
        sectionId,
        tableNumber,
        capacity: 4,
        currentStatusId: statuses[code],
        isActive,
      },
    });
    return table.id;
  }

  beforeEach(async () => {
    notify.mockClear();
    const { id: restaurantId } = await prisma.restaurant.create({ data: { name: 'REST-142' } });
    const role = await prisma.role.create({ data: { restaurantId, name: 'Owner', isOwner: true } });
    const user = await prisma.user.create({
      data: { restaurantId, roleId: role.id, name: 'Owner', email: `${restaurantId}@example.test` },
    });
    actor = {
      restaurantId,
      userId: user.id,
      roleId: role.id,
      role: 'Owner',
      isOwner: true,
      permissions: [],
      emailVerifiedAt: null,
    };
    const section = await prisma.diningSection.create({ data: { restaurantId, name: 'Floor' } });
    sectionId = section.id;
    const rows = await prisma.tableStatus.createManyAndReturn({
      data: [
        ...SYSTEM_TABLE_STATUSES.map((status) => ({ ...status, restaurantId, isSystem: true })),
        { restaurantId, code: 'OUT_OF_SERVICE', name: 'Out of Service' },
      ],
    });
    statuses = Object.fromEntries(rows.map(({ code, id }) => [code, id]));
    tableA = await createTable('T4');
    tableB = await createTable('T7');
  });

  afterEach(async () => {
    const restaurantId = actor?.restaurantId;
    if (!restaurantId) return;
    await prisma.$transaction([
      prisma.tableMoveLog.deleteMany({ where: { restaurantId } }),
      prisma.order.deleteMany({ where: { restaurantId } }),
      prisma.reservation.deleteMany({ where: { restaurantId } }),
      prisma.restaurantTable.deleteMany({ where: { restaurantId } }),
      prisma.tableStatus.deleteMany({ where: { restaurantId } }),
      prisma.guest.deleteMany({ where: { restaurantId } }),
      prisma.diningSection.deleteMany({ where: { restaurantId } }),
      prisma.user.deleteMany({ where: { restaurantId } }),
      prisma.restaurant.delete({ where: { id: restaurantId } }),
    ]);
  });

  afterAll(() => prisma.$disconnect());

  it('reserves a manually released table before create returns, with one automatic audit', async () => {
    await manual(tableA, 'AVAILABLE', 'NEEDS_CLEANING');
    await manual(tableA, 'NEEDS_CLEANING', 'AVAILABLE');

    const booking = await reservations.create(actor, newBooking(30, tableA));
    expect(booking.table?.currentStatus.code).toBe('RESERVED');
    const committed = await readTable(tableA);
    expect(committed.currentStatus.code).toBe('RESERVED');
    const result = await board.board(actor);
    expect(result.data.find(({ id }) => id === tableA)?.activeReservation?.id).toBe(booking.id);
    expect((await readTable(tableA)).statusChangedAt).toEqual(committed.statusChangedAt);
    const audits = await prisma.tableStatusAuditLog.findMany({ where: { tableId: tableA } });
    expect(audits.filter(({ isManual }) => isManual)).toHaveLength(2);
    expect(audits.filter(({ isManual }) => !isManual)).toEqual([
      expect.objectContaining({ actorUserId: actor.userId, toStatusId: statuses.RESERVED }),
    ]);
  });

  it('keeps a past booking out of Available tiles and selects the booking that holds a Reserved tile', async () => {
    const input = newBooking(120, tableB);
    const past = await reservations.create(actor, input);
    await prisma.reservation.update({
      where: { id: past.id },
      data: { reservationAt: at(-100) },
    });
    const later = await reservations.create(actor, newBooking(125, tableB, 'Later guest'));
    const tile = async () => (await board.board(actor)).data.find(({ id }) => id === tableB);
    expect(await tile()).toMatchObject({
      currentStatus: { code: 'AVAILABLE' },
      activeReservation: null,
    });
    await manual(tableB, 'AVAILABLE', 'NEEDS_CLEANING');
    await manual(tableB, 'NEEDS_CLEANING', 'AVAILABLE');
    const booked = await reservations.update(actor, later.id, {
      reservationAt: at(30).toISOString(),
    });
    expect(booked.table?.currentStatus.code).toBe('RESERVED');
    expect(await tile()).toMatchObject({
      currentStatus: { code: 'RESERVED' },
      activeReservation: { id: booked.id, guest: { guestName: 'Later guest' } },
    });
    expect((await reservations.get(actor, past.id)).guest.guestName).toBe(input.guestName);
  });

  it('reconciles assignment, reassignment, clearing, rescheduling and cancellation', async () => {
    await manual(tableB, 'AVAILABLE', 'NEEDS_CLEANING');
    await manual(tableB, 'NEEDS_CLEANING', 'AVAILABLE');
    const booking = await reservations.create(actor, newBooking(30));
    expect(booking.table).toBeNull();

    expect(
      (await reservations.assignTable(actor, booking.id, { tableId: tableB })).table?.currentStatus
        .code,
    ).toBe('RESERVED');
    const firstHold = (await readTable(tableB)).statusChangedAt;
    await reservations.assignTable(actor, booking.id, { tableId: tableB });
    expect((await readTable(tableB)).statusChangedAt).toEqual(firstHold);

    await reservations.assignTable(actor, booking.id, { tableId: tableA });
    expect((await readTable(tableB)).currentStatus.code).toBe('AVAILABLE');
    expect((await readTable(tableA)).currentStatus.code).toBe('RESERVED');
    await reservations.assignTable(actor, booking.id, { tableId: null });
    expect((await readTable(tableA)).currentStatus.code).toBe('AVAILABLE');

    await reservations.assignTable(actor, booking.id, { tableId: tableA });
    const rescheduled = await reservations.update(actor, booking.id, {
      reservationAt: at(120).toISOString(),
    });
    expect(rescheduled.table?.currentStatus.code).toBe('AVAILABLE');
    await reservations.update(actor, booking.id, { reservationAt: at(30).toISOString() });
    await reservations.cancel(actor, booking.id, {});
    expect((await readTable(tableA)).currentStatus.code).toBe('AVAILABLE');
  });

  it('recomputes both sides of a booked Change Table move', async () => {
    const booking = await reservations.create(actor, newBooking(30, tableA));
    const moves = new TableMovesRepository(prisma);
    const outcome = await moves.moveBooked(
      actor.restaurantId,
      booking.id,
      {
        toTableId: tableB,
        captainUserId: null,
        assignTableCaptain: false,
        previousCaptainUserId: null,
        actorUserId: actor.userId,
        reason: null,
        now: new Date(),
      },
      async () => {},
    );
    expect(outcome.fromTable.currentStatus.code).toBe('AVAILABLE');
    expect(outcome.toTable.currentStatus.code).toBe('RESERVED');
    expect((await reservations.get(actor, booking.id)).tableId).toBe(tableB);
  });

  it.each(['NEEDS_CLEANING', 'OUT_OF_SERVICE'])(
    'preserves %s both with and without manual history',
    async (code) => {
      const withoutAudit = await createTable('Exempt', code);
      await manual(tableA, 'AVAILABLE', code);
      const manualBooking = await reservations.create(actor, newBooking(30, tableA));
      const otherBooking = await reservations.create(actor, newBooking(30, withoutAudit));

      const result = await board.board(actor);
      for (const id of [tableA, withoutAudit]) {
        expect(result.data.find((table) => table.id === id)).toMatchObject({
          currentStatus: { code },
          activeReservation: null,
        });
      }
      await reservations.cancel(actor, otherBooking.id, {});
      expect((await readTable(withoutAudit)).currentStatus.code).toBe(code);
      await manual(tableA, code, 'AVAILABLE');
      const released = await board.board(actor);
      expect(released.data.find(({ id }) => id === tableA)).toMatchObject({
        currentStatus: { code: 'RESERVED' },
        activeReservation: { id: manualBooking.id },
      });
    },
  );

  it('prioritizes active orders and blocks cancellation while the order is active', async () => {
    const booking = await reservations.create(actor, newBooking(30, tableA));
    await prisma.order.create({
      data: {
        restaurantId: actor.restaurantId,
        tableId: tableA,
        createdByUserId: actor.userId,
        status: 'SUBMITTED',
        openedAt: new Date(),
      },
    });
    await tables.reconcileStatuses(actor.restaurantId);
    expect((await readTable(tableA)).currentStatus.code).toBe('OCCUPIED');
    await expect(reservations.cancel(actor, booking.id, {})).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect((await reservations.get(actor, booking.id)).status).toBe('BOOKED');
  });

  it('keeps a seated party occupied without showing the incoming booking as the seated guest', async () => {
    const seated = await reservations.create(actor, newBooking(120, tableA, 'Seated guest'));
    await prisma.reservation.update({
      where: { id: seated.id },
      data: { status: 'SEATED', reservationAt: at(-120) },
    });
    const upcoming = await reservations.create(actor, newBooking(30, tableA));
    expect(upcoming.table?.currentStatus.code).toBe('OCCUPIED');
    const result = await board.board(actor);
    expect(result.data.find(({ id }) => id === tableA)?.activeReservation?.id).toBe(seated.id);
  });

  it('rejects clearing an occupied table or marking it for cleaning while there is an open order', async () => {
    const order = await prisma.order.create({
      data: {
        restaurantId: actor.restaurantId,
        tableId: tableB,
        createdByUserId: actor.userId,
        status: 'OPEN',
        openedAt: new Date(),
      },
    });
    await tables.reconcileStatuses(actor.restaurantId);
    for (const statusCode of ['AVAILABLE', 'RESERVED', 'NEEDS_CLEANING']) {
      await expect(
        board.transitionStatus(actor, tableB, { statusCode, reason: 'Guests left' }),
      ).rejects.toMatchObject({ status: 409, message: TABLE_STATUS_OPEN_ORDER });
    }
    expect((await readTable(tableB)).currentStatus.code).toBe('OCCUPIED');
    expect(await prisma.tableStatusAuditLog.count({ where: { tableId: tableB } })).toBe(0);

    await prisma.order.update({ where: { id: order.id }, data: { status: 'COMPLETED' } });
    await board.transitionStatus(actor, tableB, {
      statusCode: 'NEEDS_CLEANING',
      reason: 'Service completed',
    });
    const released = await board.transitionStatus(actor, tableB, { statusCode: 'AVAILABLE' });
    expect(released.currentStatus.code).toBe('AVAILABLE');
  });

  it('rejects clearing a legacy Cleaning table while a reservation is still seated', async () => {
    const booking = await reservations.create(actor, newBooking(30, tableB));
    await prisma.reservation.update({ where: { id: booking.id }, data: { status: 'SEATED' } });
    await prisma.restaurantTable.update({
      where: { id: tableB },
      data: { currentStatusId: statuses.NEEDS_CLEANING },
    });
    const auditCount = await prisma.tableStatusAuditLog.count({ where: { tableId: tableB } });

    await expect(
      board.transitionStatus(actor, tableB, { statusCode: 'AVAILABLE' }),
    ).rejects.toMatchObject({ status: 409, message: TABLE_STATUS_SEATED_RESERVATION });
    expect((await readTable(tableB)).currentStatus.code).toBe('NEEDS_CLEANING');
    expect(await prisma.tableStatusAuditLog.count({ where: { tableId: tableB } })).toBe(auditCount);

    await reservations.cancel(actor, booking.id, {});
    const released = await board.transitionStatus(actor, tableB, { statusCode: 'AVAILABLE' });
    expect(released.currentStatus.code).toBe('AVAILABLE');
  });

  it('checks the hold for walk-in intake and seats the guest after the booking is released', async () => {
    const booking = await reservations.create(actor, newBooking(30, tableA));
    const walkIns = new WalkInsService(repository);
    const { guestName, phoneNumber, partySize } = newBooking(0, tableA, 'Walk-in guest');
    const intake = { tableId: tableA, guestName, phoneNumber, partySize };

    await expect(walkIns.create(actor, intake)).rejects.toBeInstanceOf(ConflictException);
    await reservations.assignTable(actor, booking.id, { tableId: tableB });

    const seated = await walkIns.create(actor, intake);
    expect(seated.table?.currentStatus.code).toBe('OCCUPIED');
    const result = await board.board(actor);
    expect(result.data.find(({ id }) => id === tableA)?.activeReservation?.id).toBe(seated.id);
    expect(result.data.find(({ id }) => id === tableB)?.activeReservation?.id).toBe(booking.id);
  });

  it('rejects writes to inactive or oversized tables without creating a booking', async () => {
    const inactive = await createTable('Inactive', 'RESERVED', false);
    await expect(reservations.create(actor, newBooking(30, inactive))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      reservations.create(actor, { ...newBooking(30, tableA), partySize: 5 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await tables.reconcileStatuses(actor.restaurantId);
    expect((await readTable(inactive)).currentStatus.code).toBe('RESERVED');
    expect(await prisma.reservation.count({ where: { restaurantId: actor.restaurantId } })).toBe(0);
  });

  it('rejects another restaurant’s table and keeps the table and its tenant untouched', async () => {
    const original = actor.restaurantId;
    const other = await prisma.restaurant.create({ data: { name: 'Other restaurant' } });
    try {
      await expect(
        reservations.create({ ...actor, restaurantId: other.id }, newBooking(30, tableA)),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect((await readTable(tableA)).restaurantId).toBe(original);
      expect((await readTable(tableA)).currentStatus.code).toBe('AVAILABLE');
    } finally {
      await prisma.restaurant.delete({ where: { id: other.id } });
    }
  });

  it('rolls back the reservation and guest when reconciliation fails before commit', async () => {
    await prisma.tableStatus.update({
      where: { id: statuses.RESERVED },
      data: { isActive: false },
    });
    const input = newBooking(30, tableA);
    await expect(reservations.create(actor, input)).rejects.toThrow(
      'Active table status RESERVED is not configured',
    );

    const { restaurantId } = actor;
    expect(
      await prisma.guest.count({ where: { restaurantId, phoneNumber: input.phoneNumber } }),
    ).toBe(0);
    expect(await prisma.reservation.count({ where: { restaurantId } })).toBe(0);
    expect(await prisma.tableStatusAuditLog.count({ where: { tableId: tableA } })).toBe(0);
    expect((await readTable(tableA)).currentStatus.code).toBe('AVAILABLE');
    expect(notify).not.toHaveBeenCalled();
  });

  it('rolls back schedule and guest edits while allowing metadata-only updates', async () => {
    const booking = await reservations.create(actor, newBooking(30, tableA));
    await prisma.tableStatus.update({
      where: { id: statuses.AVAILABLE },
      data: { isActive: false },
    });
    await expect(
      reservations.update(actor, booking.id, {
        reservationAt: at(120).toISOString(),
        guest: { guestName: 'Updated guest' },
      }),
    ).rejects.toThrow('Active table status AVAILABLE is not configured');

    expect(await reservations.get(actor, booking.id)).toMatchObject({
      reservationAt: booking.reservationAt,
      guest: { guestName: booking.guest.guestName },
      table: { currentStatus: { code: 'RESERVED' } },
    });
    expect(await reservations.update(actor, booking.id, { notes: 'Window seat' })).toMatchObject({
      notes: 'Window seat',
    });
  });

  it('serializes overlapping creates and allows opposite-direction reassignments without deadlock', async () => {
    const first = newBooking(30, tableA);
    const results = await Promise.allSettled([
      reservations.create(actor, first),
      reservations.create(actor, { ...newBooking(30, tableA), reservationAt: first.reservationAt }),
    ]);
    const [fulfilled] = results.filter((result) => result.status === 'fulfilled');
    const [rejected] = results.filter((result) => result.status === 'rejected');
    expect(fulfilled?.value.table?.currentStatus.code).toBe('RESERVED');
    expect(rejected?.reason).toBeInstanceOf(ConflictException);

    const second = await reservations.create(actor, newBooking(150, tableB));
    await Promise.all([
      reservations.assignTable(actor, fulfilled.value.id, { tableId: tableB }),
      reservations.assignTable(actor, second.id, { tableId: tableA }),
    ]);
    expect((await readTable(tableA)).currentStatus.code).toBe('AVAILABLE');
    expect((await readTable(tableB)).currentStatus.code).toBe('RESERVED');
  });

  it('skips a locked candidate during a sweep and respects the status committed by the writer', async () => {
    const booking = await reservations.create(actor, newBooking(125, tableA));
    await prisma.reservation.update({ where: { id: booking.id }, data: { reservationAt: at(30) } });
    const locked = gate();
    const release = gate();
    const writer = prisma.$transaction(async (tx) => {
      await tx.restaurantTable.update({
        where: { id: tableA },
        data: { currentStatusId: statuses.OUT_OF_SERVICE },
      });
      locked.open();
      await release.ready;
    });
    try {
      await Promise.race([locked.ready, writer]);
      await tables.reconcileStatuses(actor.restaurantId);
      expect((await readTable(tableA)).currentStatus.code).toBe('AVAILABLE');
    } finally {
      release.open();
      await writer;
    }
    await tables.reconcileStatuses(actor.restaurantId);
    expect((await readTable(tableA)).currentStatus.code).toBe('OUT_OF_SERVICE');
  });
});
