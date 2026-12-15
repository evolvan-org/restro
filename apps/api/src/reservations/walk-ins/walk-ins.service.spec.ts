import { ConflictException } from '@nestjs/common';
import { API_ERROR_CODES, type CreateWalkInRequest } from '@rms/api-contract';
import type { Prisma } from '@rms/db';

import type { Actor } from '../../common/auth/authenticated-request';
import type { NotificationsService } from '../../notifications/notifications.service';
import type {
  OpenVisit,
  ReservationRecord,
  ReservationsRepository,
  WalkInAttachment,
  WalkInTableContext,
} from '../reservations.repository';
import type { ReservationsService } from '../reservations.service';
import { WalkInsService } from './walk-ins.service';

const TABLE = 'ae7eb0c0-433f-4ea1-9f8d-75c383f3e905';
const SECONDARY_TABLE = '8655432b-f603-468b-8218-f10a2bca727c';
const actor: Actor = {
  restaurantId: 'r1',
  userId: 'host',
  roleId: 'role-host',
  role: 'Reception',
  isOwner: false,
  permissions: [],
  emailVerifiedAt: null,
};
// Party B, whom the host is recording.
const input: CreateWalkInRequest = {
  guestName: 'Asha',
  phoneNumber: '9457536532',
  partySize: 2,
  tableId: TABLE,
  secondaryTableIds: [],
};
const bookings = {
  guestPhoneProof: jest.fn().mockResolvedValue(null),
} as unknown as ReservationsService;

type Decision = { captainUserId: string | null; attach: WalkInAttachment | null };

/** Runs only the service's validation against a table, returning what it asks the repository to do. */
async function validate(
  tableStatus: string,
  visit: OpenVisit,
  attachToOpenOrder?: CreateWalkInRequest['attachToOpenOrder'],
  secondary?: { status: string; visit?: OpenVisit },
): Promise<Decision> {
  let decision: Decision | undefined;
  const repository = {
    createWalkIn: jest.fn(async (_r, _u, _d, check: (c: WalkInTableContext) => Promise<never>) => {
      decision = await check({
        tx: {} as Prisma.TransactionClient,
        findGuestByPhone: jest.fn().mockResolvedValue(null),
        findTable: async (id) => ({
          id,
          sectionId: 'section',
          tableNumber: id === TABLE ? 'T4' : 'T5',
          mergedIntoTableId: null,
          captainUserId: 'captain',
          capacity: 4,
          isActive: true,
          currentStatus: { code: id === TABLE ? tableStatus : (secondary?.status ?? 'AVAILABLE') },
        }),
        findOverlap: jest.fn().mockResolvedValue(null),
        findOpenVisit: async (id) => (id === TABLE ? visit : (secondary?.visit ?? empty)),
      });
      throw new Error('stop after validation');
    }),
  } as unknown as ReservationsRepository;
  const notifications = { reservationCreated: jest.fn() } as unknown as NotificationsService;
  await new WalkInsService(repository, notifications, bookings)
    .create(actor, {
      ...input,
      ...(attachToOpenOrder !== undefined && { attachToOpenOrder }),
      ...(secondary && { secondaryTableIds: [SECONDARY_TABLE], partySize: 6 }),
    })
    .catch((error: unknown) => {
      if (!(error instanceof Error && error.message === 'stop after validation')) throw error;
    });
  return decision!;
}

it('notifies staff once the walk-in reservation has been saved', async () => {
  const now = new Date();
  const record: ReservationRecord = {
    id: 'reservation',
    guestId: 'guest',
    tableId: TABLE,
    captainUserId: 'captain',
    table: {
      id: TABLE,
      tableNumber: 'T4',
      capacity: 4,
      currentStatus: { id: 'occupied', code: 'OCCUPIED', name: 'Occupied' },
    },
    orders: [],
    secondaryTables: [],
    createdByUserId: actor.userId,
    reservationAt: now,
    partySize: input.partySize,
    status: 'SEATED',
    notes: null,
    cancellationReason: null,
    guest: {
      id: 'guest',
      guestName: input.guestName,
      phoneNumber: input.phoneNumber,
      phoneVerifiedAt: null,
      createdAt: now,
      updatedAt: now,
    },
    createdAt: now,
    updatedAt: now,
  };
  const repository = {
    createWalkIn: jest.fn().mockResolvedValue(record),
  } as unknown as ReservationsRepository;
  const reservationCreated = jest.fn().mockResolvedValue(undefined);
  const service = new WalkInsService(
    repository,
    { reservationCreated } as unknown as NotificationsService,
    bookings,
  );

  const reservation = await service.create(actor, input);

  expect(reservation).toMatchObject({ id: record.id, status: 'SEATED' });
  expect(reservationCreated).toHaveBeenCalledTimes(1);
  expect(reservationCreated).toHaveBeenCalledWith(actor.restaurantId, reservation);
});

// Party A scanned the QR and sent a round for approval; nothing approved yet, table still AVAILABLE.
const partyAWaiting: OpenVisit = {
  order: null,
  qrSession: {
    id: 'qr-a',
    reservationId: null,
    guests: [{ displayName: 'Ravi', phoneNumber: '9000000000' }],
  },
  hasSeatedParty: false,
};
const empty: OpenVisit = { order: null, qrSession: null, hasSeatedParty: false };
const confirmPartyA = { kind: 'qr-session', id: 'qr-a' } as const;

describe('WalkInsService · guests already ordering at the table by QR', () => {
  it('asks the host about Party A before seating Party B, even on an AVAILABLE table', async () => {
    const error = await validate('AVAILABLE', partyAWaiting).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    const body = (error as ConflictException).getResponse() as { code: string; message: string };
    expect(body.code).toBe(API_ERROR_CODES.WALK_IN_TABLE_HAS_OPEN_VISIT);
    expect(body.message).toContain('Ravi (9000000000)');
    expect(body).toMatchObject({ openVisit: confirmPartyA });
  });

  it('claims the QR visit when the host confirms it is the same party', async () => {
    await expect(validate('AVAILABLE', partyAWaiting, confirmPartyA)).resolves.toEqual({
      captainUserId: 'captain',
      attach: { orderId: null, qrSessionId: 'qr-a' },
      phoneVerifiedAt: null,
    });
  });

  it('claims both the QR visit and its order once a round was approved', async () => {
    const visit: OpenVisit = { ...partyAWaiting, order: { id: 'qr-order', reservationId: null } };
    await expect(validate('OCCUPIED', visit, confirmPartyA)).resolves.toEqual({
      captainUserId: 'captain',
      attach: { orderId: 'qr-order', qrSessionId: 'qr-a' },
      phoneVerifiedAt: null,
    });
  });

  it('uses the combined capacity to seat the confirmed QR party with its existing order', async () => {
    const visit: OpenVisit = { ...partyAWaiting, order: { id: 'qr-order', reservationId: null } };
    await expect(
      validate('OCCUPIED', visit, confirmPartyA, { status: 'AVAILABLE' }),
    ).resolves.toEqual({
      captainUserId: 'captain',
      attach: { orderId: 'qr-order', qrSessionId: 'qr-a' },
      phoneVerifiedAt: null,
    });
  });

  it('still requires a free secondary table when staff confirm the QR party', async () => {
    await expect(
      validate('OCCUPIED', partyAWaiting, confirmPartyA, { status: 'OCCUPIED' }),
    ).rejects.toThrow('Every merged table must be Available.');
  });

  it('blocks a secondary table that already has its own QR visit', async () => {
    await expect(
      validate('AVAILABLE', empty, undefined, { status: 'AVAILABLE', visit: partyAWaiting }),
    ).rejects.toThrow('A selected secondary table already has a QR visit.');
  });

  it('asks for fresh confirmation if a different QR party is now at the table', async () => {
    const replacement = {
      ...partyAWaiting,
      qrSession: { ...partyAWaiting.qrSession!, id: 'qr-b' },
    };
    const error = await validate('AVAILABLE', replacement, confirmPartyA).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: API_ERROR_CODES.WALK_IN_TABLE_HAS_OPEN_VISIT,
      openVisit: { kind: 'qr-session', id: 'qr-b' },
    });
  });

  it('ignores a QR visit nobody has joined', async () => {
    const visit: OpenVisit = {
      ...partyAWaiting,
      qrSession: { ...partyAWaiting.qrSession!, guests: [] },
    };
    await expect(validate('AVAILABLE', visit)).resolves.toEqual({
      captainUserId: 'captain',
      attach: null,
      phoneVerifiedAt: null,
    });
  });

  it('keeps the plain block when a party is already seated there', async () => {
    const error = await validate(
      'OCCUPIED',
      { order: { id: 'o1', reservationId: 'other' }, qrSession: null, hasSeatedParty: true },
      confirmPartyA,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).not.toMatchObject({
      code: API_ERROR_CODES.WALK_IN_TABLE_HAS_OPEN_VISIT,
    });
  });

  it('refuses to attach when nobody is ordering at the table', async () => {
    await expect(validate('AVAILABLE', empty, confirmPartyA)).rejects.toThrow('no QR guests');
  });

  it('seats a normal walk-in on an empty available table', async () => {
    await expect(validate('AVAILABLE', empty)).resolves.toEqual({
      captainUserId: 'captain',
      attach: null,
      phoneVerifiedAt: null,
    });
  });
});
