import { randomUUID } from 'node:crypto';

import { API_ERROR_CODES } from '@rms/api-contract';
import { Prisma, SYSTEM_TABLE_STATUSES } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import { PrismaService } from '../common/database/prisma.service';
import type { RateLimitService } from '../common/rate-limit/rate-limit.service';
import type { EmailService } from '../email/email.service';
import type { LossFlagService } from '../loss/loss-flag.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { PhoneVerificationService } from '../phone-verification/phone-verification.service';
import { QrStaffRepository } from '../qr-ordering/qr-staff.repository';
import { GuestsRepository } from '../reservations/guests/guests.repository';
import { ReservationsRepository } from '../reservations/reservations.repository';
import { ReservationsService } from '../reservations/reservations.service';
import { WalkInsService } from '../reservations/walk-ins/walk-ins.service';
import type { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import { TablesRepository } from '../table/tables.repository';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { BillApprovalService } from './bill-approval.service';
import { BillsRepository } from './bills.repository';
import { BillsService } from './bills.service';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

/**
 * REST-157: the T1 incident end to end. A guest orders by QR, staff seat the same guest as a
 * walk-in, the round is approved, the bill is paid, and the table can be marked available.
 */
describeWithPostgres('QR visit checkout in PostgreSQL', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const tables = new TablesRepository(prisma);
  const reservationsRepository = new ReservationsRepository(prisma, new GuestsRepository(prisma));
  const reservations = new ReservationsService(
    reservationsRepository,
    { reservationCreated: jest.fn() } as unknown as NotificationsService,
    { consumeIn: () => Promise.resolve(new Date()) } as unknown as PhoneVerificationService,
    {} as BillApprovalService,
  );
  const walkIns = new WalkInsService(reservationsRepository, reservations);
  const qrStaff = new QrStaffRepository(prisma);
  const bills = new BillsService(
    new BillsRepository(prisma),
    { publish: jest.fn() } as unknown as QrRealtimePublisher,
    { onDiscount: jest.fn(), onBillCancelled: jest.fn() } as unknown as LossFlagService,
    {} as WhatsAppService,
    { createMessage: jest.fn().mockResolvedValue({}) } as unknown as WhatsAppSettingsRepository,
    {} as BillApprovalService,
    { consume: jest.fn() } as unknown as RateLimitService,
    { send: jest.fn() } as unknown as EmailService,
  );

  let actor: Actor;
  let statuses: Record<string, string>;
  let t1: string;
  let guestNumber = 0;
  const phone = (): string => `+1666${String(++guestNumber).padStart(7, '0')}`;

  beforeEach(async () => {
    const { id: restaurantId } = await prisma.restaurant.create({ data: { name: 'REST-157' } });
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
      features: [],
      subscription: null,
    };
    const section = await prisma.diningSection.create({ data: { restaurantId, name: 'Floor' } });
    const rows = await prisma.tableStatus.createManyAndReturn({
      data: SYSTEM_TABLE_STATUSES.map((status) => ({ ...status, restaurantId, isSystem: true })),
    });
    statuses = Object.fromEntries(rows.map(({ code, id }) => [code, id]));
    t1 = (
      await prisma.restaurantTable.create({
        data: {
          restaurantId,
          sectionId: section.id,
          tableNumber: 'T1',
          capacity: 4,
          currentStatusId: statuses.AVAILABLE!,
        },
      })
    ).id;
  });

  afterAll(() => prisma.$disconnect());

  /** A guest scans the table's QR and sends one round, left awaiting approval. */
  async function qrRoundAwaiting(tableId: string, name = 'Ravi') {
    const { restaurantId } = actor;
    const guest = await prisma.guest.create({
      data: { restaurantId, guestName: name, phoneNumber: phone() },
    });
    const session = await prisma.qrSession.create({ data: { restaurantId, tableId } });
    const qrGuest = await prisma.qrGuest.create({
      data: {
        restaurantId,
        sessionId: session.id,
        guestId: guest.id,
        displayName: name,
        secretHash: randomUUID().replace(/-/g, ''),
      },
    });
    const category = await prisma.menuCategory.create({
      data: { restaurantId, name: `Starters ${guestNumber}`, categoryType: 'FOOD' },
    });
    const dish = await prisma.menuItem.create({
      data: {
        restaurantId,
        categoryId: category.id,
        name: 'Paneer Tikka',
        price: new Prisma.Decimal(150),
        itemType: 'FOOD',
        recipeRequired: false,
      },
    });
    const round = await prisma.qrRound.create({
      data: {
        restaurantId,
        sessionId: session.id,
        tableId,
        roundNumber: 1,
        submittedByGuestId: qrGuest.id,
        idempotencyKey: randomUUID(),
        subtotal: new Prisma.Decimal(300),
        submittedAt: new Date(),
        items: {
          create: {
            menuItemId: dish.id,
            addedByGuestId: qrGuest.id,
            requestedQuantity: 2,
            quantity: 2,
            unitPrice: new Prisma.Decimal(150),
          },
        },
      },
    });
    return { session, round };
  }

  function approve(roundId: string) {
    return qrStaff.withLockedRound(
      actor.restaurantId,
      roundId,
      ({ round, tx, seatedIds }) =>
        qrStaff.approveRound(tx, {
          restaurantId: actor.restaurantId,
          roundId,
          sessionId: round!.sessionId,
          tableId: round!.tableId,
          seatedIds,
          approverUserId: actor.userId,
          edits: new Map(),
          note: null,
          now: new Date(),
        }),
      {},
    );
  }

  /** The kitchen serves everything on the order, and the bill is generated. */
  async function serveAndBill(orderId: string) {
    await prisma.kot.updateMany({ where: { orderId }, data: { status: 'COMPLETED' } });
    await prisma.order.update({ where: { id: orderId }, data: { status: 'SUBMITTED' } });
    return bills.generate(actor, orderId);
  }

  const payInFull = (
    bill: { id: string; totalAmount: string },
    billPartyReservationId?: string | null,
  ) =>
    bills.recordPayment(actor, bill.id, {
      paymentMethod: 'CASH',
      amount: bill.totalAmount,
      waSendReceipt: false,
      ...(billPartyReservationId !== undefined && { billPartyReservationId }),
    });

  const markAvailable = () =>
    tables.updateStatus(actor.restaurantId, t1, {
      fromStatusId: statuses.NEEDS_CLEANING!,
      toStatusId: statuses.AVAILABLE!,
      toStatusCode: 'AVAILABLE',
      actorUserId: actor.userId,
      reason: 'Cleaned',
    });

  it('replays T1: QR round, same-party walk-in, approval, full payment, then Mark available', async () => {
    const { session, round } = await qrRoundAwaiting(t1);
    const intake = {
      tableId: t1,
      secondaryTableIds: [],
      guestName: 'Ravi',
      phoneNumber: phone(),
      partySize: 2,
    };
    await expect(walkIns.create(actor, intake)).rejects.toMatchObject({
      response: { code: API_ERROR_CODES.TABLE_HAS_OPEN_QR_VISIT },
    });
    const walkIn = await walkIns.create(actor, {
      ...intake,
      attachToOpenOrder: { kind: 'qr-session', id: session.id },
    });

    const approved = await approve(round.id);
    expect(approved).toMatchObject({ kind: 'approved' });
    const orders = await prisma.order.findMany({ where: { restaurantId: actor.restaurantId } });
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ reservationId: walkIn.id });

    const bill = await serveAndBill(orders[0]!.id);
    await payInFull(bill);

    expect(await prisma.reservation.findUnique({ where: { id: walkIn.id } })).toMatchObject({
      status: 'COMPLETED',
    });
    expect(await prisma.qrSession.findUnique({ where: { id: session.id } })).toMatchObject({
      status: 'CLOSED',
      reservationId: walkIn.id,
    });
    expect(await prisma.bill.count({ where: { restaurantId: actor.restaurantId } })).toBe(1);
    expect(await markAvailable()).toBe('updated');
  });

  it('asks whose bill an unlinked order is before payment, then completes the chosen party', async () => {
    // An order left unlinked before REST-157: approved before staff recorded anyone, and the
    // party seated with no link to it.
    const { round } = await qrRoundAwaiting(t1);
    await approve(round.id);
    const order = await prisma.order.findFirstOrThrow({
      where: { restaurantId: actor.restaurantId },
    });
    const party = await prisma.reservation.create({
      data: {
        restaurantId: actor.restaurantId,
        guestId: (
          await prisma.guest.create({
            data: { restaurantId: actor.restaurantId, guestName: 'Ravi', phoneNumber: phone() },
          })
        ).id,
        tableId: t1,
        createdByUserId: actor.userId,
        reservationAt: new Date(),
        partySize: 2,
        status: 'SEATED',
      },
    });
    await prisma.qrSession.updateMany({
      where: { orderId: order.id },
      data: { reservationId: null },
    });

    const bill = await serveAndBill(order.id);
    await expect(payInFull(bill)).rejects.toMatchObject({
      response: {
        code: API_ERROR_CODES.BILL_PARTY_UNCONFIRMED,
        seatedParties: [expect.objectContaining({ reservationId: party.id })],
      },
    });
    expect(await prisma.bill.findUnique({ where: { id: bill.id } })).toMatchObject({
      status: 'OPEN',
    });

    await payInFull(bill, party.id);
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({
      status: 'COMPLETED',
      reservationId: party.id,
    });
    expect(await prisma.reservation.findUnique({ where: { id: party.id } })).toMatchObject({
      status: 'COMPLETED',
    });
    expect(await markAvailable()).toBe('updated');
  });

  it('recovers the party from the order’s explicitly linked QR visit without asking', async () => {
    const { session, round } = await qrRoundAwaiting(t1);
    await approve(round.id);
    const order = await prisma.order.findFirstOrThrow({
      where: { restaurantId: actor.restaurantId },
    });
    const party = await walkIns
      .create(actor, {
        tableId: t1,
        secondaryTableIds: [],
        guestName: 'Ravi',
        phoneNumber: phone(),
        partySize: 2,
        attachToOpenOrder: { kind: 'qr-session', id: session.id },
      })
      .then(({ id }) => id);
    // Simulate an older link: the visit knows its party, the order doesn't.
    await prisma.order.update({ where: { id: order.id }, data: { reservationId: null } });

    await payInFull(await serveAndBill(order.id));
    expect(await prisma.reservation.findUnique({ where: { id: party } })).toMatchObject({
      status: 'COMPLETED',
    });
  });

  it('keeps another party’s waiting QR visit open and the table occupied when the bill is not theirs', async () => {
    // Party A's bill, unlinked; Party B seated; Party C's round still waiting at the same table.
    const { round } = await qrRoundAwaiting(t1, 'Asha');
    await approve(round.id);
    const order = await prisma.order.findFirstOrThrow({
      where: { restaurantId: actor.restaurantId },
    });
    await prisma.qrSession.updateMany({
      where: { orderId: order.id },
      data: { status: 'CLOSED' }, // A's visit already ended; only the bill is left.
    });
    const partyB = await prisma.reservation.create({
      data: {
        restaurantId: actor.restaurantId,
        guestId: (
          await prisma.guest.create({
            data: { restaurantId: actor.restaurantId, guestName: 'Bina', phoneNumber: phone() },
          })
        ).id,
        tableId: t1,
        createdByUserId: actor.userId,
        reservationAt: new Date(),
        partySize: 2,
        status: 'SEATED',
      },
    });
    const waiting = await qrRoundAwaiting(t1, 'Chirag');

    await payInFull(await serveAndBill(order.id), null);

    expect(await prisma.reservation.findUnique({ where: { id: partyB.id } })).toMatchObject({
      status: 'SEATED',
    });
    expect(await prisma.qrSession.findUnique({ where: { id: waiting.session.id } })).toMatchObject({
      status: 'OPEN',
    });
    const table = await prisma.restaurantTable.findUniqueOrThrow({
      where: { id: t1 },
      include: { currentStatus: true },
    });
    expect(table.currentStatus.code).toBe('OCCUPIED');
  });
});
