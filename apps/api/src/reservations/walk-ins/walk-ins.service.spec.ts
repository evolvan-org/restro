import { ConflictException } from '@nestjs/common';
import { API_ERROR_CODES } from '@rms/api-contract';

import type { Actor } from '../../common/auth/authenticated-request';
import type {
  OpenVisit,
  ReservationsRepository,
  WalkInAttachment,
  WalkInTableContext,
} from '../reservations.repository';
import { WalkInsService } from './walk-ins.service';

const TABLE = 'ae7eb0c0-433f-4ea1-9f8d-75c383f3e905';
const actor = { restaurantId: 'r1', userId: 'host' } as Actor;
// Party B, whom the host is recording.
const input = { guestName: 'Asha', phoneNumber: '9457536532', partySize: 2, tableId: TABLE };

type Decision = { captainUserId: string | null; attach: WalkInAttachment | null };

/** Runs only the service's validation against a table, returning what it asks the repository to do. */
async function validate(
  tableStatus: string,
  visit: OpenVisit,
  attachToOpenOrder?: boolean,
): Promise<Decision> {
  let decision: Decision | undefined;
  const repository = {
    createWalkIn: jest.fn(async (_r, _u, _d, check: (c: WalkInTableContext) => Promise<never>) => {
      decision = await check({
        findTable: jest.fn().mockResolvedValue({
          captainUserId: 'captain',
          capacity: 4,
          isActive: true,
          currentStatus: { code: tableStatus },
        }),
        findOverlap: jest.fn().mockResolvedValue(null),
        findOpenVisit: jest.fn().mockResolvedValue(visit),
      });
      throw new Error('stop after validation');
    }),
  } as unknown as ReservationsRepository;
  await new WalkInsService(repository)
    .create(actor, { ...input, ...(attachToOpenOrder !== undefined && { attachToOpenOrder }) })
    .catch((error: unknown) => {
      if (!(error instanceof Error && error.message === 'stop after validation')) throw error;
    });
  return decision!;
}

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

describe('WalkInsService · guests already ordering at the table by QR', () => {
  it('asks the host about Party A before seating Party B, even on an AVAILABLE table', async () => {
    const error = await validate('AVAILABLE', partyAWaiting).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    const body = (error as ConflictException).getResponse() as { code: string; message: string };
    expect(body.code).toBe(API_ERROR_CODES.WALK_IN_TABLE_HAS_OPEN_VISIT);
    expect(body.message).toContain('Ravi (9000000000)');
  });

  it('claims the QR visit when the host confirms it is the same party', async () => {
    await expect(validate('AVAILABLE', partyAWaiting, true)).resolves.toEqual({
      captainUserId: 'captain',
      attach: { orderId: null, qrSessionId: 'qr-a' },
    });
  });

  it('claims both the QR visit and its order once a round was approved', async () => {
    const visit: OpenVisit = { ...partyAWaiting, order: { id: 'qr-order', reservationId: null } };
    await expect(validate('OCCUPIED', visit, true)).resolves.toEqual({
      captainUserId: 'captain',
      attach: { orderId: 'qr-order', qrSessionId: 'qr-a' },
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
    });
  });

  it('keeps the plain block when a party is already seated there', async () => {
    const error = await validate(
      'OCCUPIED',
      { order: { id: 'o1', reservationId: 'other' }, qrSession: null, hasSeatedParty: true },
      true,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).not.toMatchObject({
      code: API_ERROR_CODES.WALK_IN_TABLE_HAS_OPEN_VISIT,
    });
  });

  it('refuses to attach when nobody is ordering at the table', async () => {
    await expect(validate('AVAILABLE', empty, true)).rejects.toThrow('no QR guests');
  });

  it('seats a normal walk-in on an empty available table', async () => {
    await expect(validate('AVAILABLE', empty)).resolves.toEqual({
      captainUserId: 'captain',
      attach: null,
    });
  });
});
