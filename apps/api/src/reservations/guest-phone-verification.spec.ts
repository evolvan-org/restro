import type { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PhoneVerificationService } from '../phone-verification/phone-verification.service';
import type {
  ReservationsRepository,
  ReservationTableContext,
  WalkInTableContext,
} from './reservations.repository';
import { ReservationsService } from './reservations.service';
import { WalkInsService } from './walk-ins/walk-ins.service';

const ACTOR = { restaurantId: 'r1', userId: 'u1' } as Actor;
const PHONE = '+919876543210';
const TOKEN = 'v'.repeat(43);
const VERIFIED_AT = new Date('2026-12-08T10:00:00Z');
const TX = {} as Prisma.TransactionClient;

function context(guest: { phoneVerifiedAt: Date | null } | null): ReservationTableContext {
  return {
    tx: TX,
    findGuestByPhone: jest.fn().mockResolvedValue(guest),
    findTable: jest.fn().mockResolvedValue({
      captainUserId: 'cap',
      capacity: 4,
      isActive: true,
      currentStatus: { code: 'AVAILABLE' },
    }),
    findOverlap: jest.fn().mockResolvedValue(null),
  };
}

function reservationRecord(phoneNumber: string) {
  const now = new Date();
  return {
    id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    guestId: '7c9e6679-7425-40de-944b-e07fc1f90ae8',
    tableId: null,
    table: null,
    captainUserId: null,
    createdByUserId: 'u1',
    reservationAt: new Date(Date.now() + 86_400_000),
    partySize: 2,
    status: 'BOOKED' as const,
    notes: null,
    cancellationReason: null,
    bills: [],
    guest: {
      id: '7c9e6679-7425-40de-944b-e07fc1f90ae8',
      guestName: 'Riya',
      phoneNumber,
      phoneVerifiedAt: null,
      createdAt: now,
      updatedAt: now,
    },
    createdAt: now,
    updatedAt: now,
  };
}

function setup(guest: { phoneVerifiedAt: Date | null } | null) {
  const ctx = context(guest);
  const phoneVerification = { consumeIn: jest.fn().mockResolvedValue(VERIFIED_AT) };
  const decisions: unknown[] = [];
  const guestUpdates: unknown[] = [];
  const repository = {
    createBooking: jest.fn(
      async (
        _r: string,
        _u: string,
        _d: unknown,
        validate: (c: ReservationTableContext) => Promise<unknown>,
      ) => {
        decisions.push(await validate(ctx));
        throw new Error('stop-after-validate');
      },
    ),
    createWalkIn: jest.fn(
      async (
        _r: string,
        _u: string,
        _d: unknown,
        validate: (c: WalkInTableContext) => Promise<unknown>,
      ) => {
        decisions.push(
          await validate({
            ...ctx,
            findOpenVisit: jest.fn().mockResolvedValue({
              order: null,
              qrSession: null,
              hasSeatedParty: false,
            }),
          }),
        );
        throw new Error('stop-after-validate');
      },
    ),
    withLockedReservation: jest.fn(
      async (_r: string, _id: string, edit: (c: unknown) => Promise<unknown>) =>
        edit({
          ...ctx,
          reservation: reservationRecord('98765 43210'),
          findActiveOrder: jest.fn().mockResolvedValue(null),
          update: jest.fn((_data: unknown, guestUpdate: unknown) => {
            guestUpdates.push(guestUpdate);
            return Promise.reject(new Error('stop-after-update'));
          }),
        }),
    ),
  };
  const reservations = new ReservationsService(
    repository as unknown as ReservationsRepository,
    {} as NotificationsService,
    phoneVerification as unknown as PhoneVerificationService,
  );
  const walkIns = new WalkInsService(
    repository as unknown as ReservationsRepository,
    {} as NotificationsService,
    reservations,
  );
  return { reservations, walkIns, phoneVerification, decisions, guestUpdates };
}

const booking = {
  guestName: 'Riya',
  phoneNumber: PHONE,
  partySize: 2,
  reservationAt: new Date(Date.now() + 86_400_000).toISOString(),
  phoneVerificationToken: TOKEN,
  secondaryTableIds: [],
};

describe('guest phone verification for reservations and walk-ins (REST-116)', () => {
  it('spends a GUEST_INTAKE proof for a new guest and records when it was verified', async () => {
    const { reservations, phoneVerification, decisions } = setup(null);
    await expect(reservations.create(ACTOR, booking)).rejects.toThrow('stop-after-validate');
    expect(phoneVerification.consumeIn).toHaveBeenCalledWith(
      TX,
      { purpose: 'GUEST_INTAKE', restaurantId: 'r1' },
      PHONE,
      TOKEN,
    );
    expect(decisions[0]).toEqual({ captainUserId: null, phoneVerifiedAt: VERIFIED_AT });
  });

  it('needs a proof for a known guest whose number was never verified', async () => {
    const { walkIns, phoneVerification } = setup({ phoneVerifiedAt: null });
    await expect(
      walkIns.create(ACTOR, {
        guestName: 'Riya',
        phoneNumber: PHONE,
        partySize: 2,
        tableId: '7c9e6679-7425-40de-944b-e07fc1f90ae9',
        secondaryTableIds: [],
      }),
    ).rejects.toThrow('stop-after-validate');
    expect(phoneVerification.consumeIn).toHaveBeenCalledWith(
      TX,
      { purpose: 'GUEST_INTAKE', restaurantId: 'r1' },
      PHONE,
      undefined,
    );
  });

  it('skips the code for a guest whose number is already verified', async () => {
    const { walkIns, phoneVerification, decisions } = setup({ phoneVerifiedAt: VERIFIED_AT });
    await expect(
      walkIns.create(ACTOR, {
        guestName: 'Riya',
        phoneNumber: PHONE,
        partySize: 2,
        tableId: '7c9e6679-7425-40de-944b-e07fc1f90ae9',
        secondaryTableIds: [],
      }),
    ).rejects.toThrow('stop-after-validate');
    expect(phoneVerification.consumeIn).not.toHaveBeenCalled();
    expect(decisions[0]).toEqual({ captainUserId: 'cap', attach: null, phoneVerifiedAt: null });
  });

  it('does not save when the proof is refused', async () => {
    const { reservations, phoneVerification } = setup(null);
    phoneVerification.consumeIn.mockRejectedValue(new Error('verify first'));
    await expect(reservations.create(ACTOR, booking)).rejects.toThrow('verify first');
  });

  it('asks again only when an edit changes the number', async () => {
    const changed = setup(null);
    await expect(
      changed.reservations.update(ACTOR, 'id', {
        guest: { phoneNumber: '+919999999999' },
        phoneVerificationToken: TOKEN,
      }),
    ).rejects.toThrow('stop-after-update');
    expect(changed.phoneVerification.consumeIn).toHaveBeenCalledWith(
      TX,
      { purpose: 'GUEST_INTAKE', restaurantId: 'r1' },
      '+919999999999',
      TOKEN,
    );
    expect(changed.guestUpdates[0]).toEqual({
      phoneNumber: '+919999999999',
      phoneVerifiedAt: VERIFIED_AT,
    });

    // Stored as "98765 43210": the same number in E.164 only fixes its spelling.
    const respelled = setup(null);
    await expect(
      respelled.reservations.update(ACTOR, 'id', { guest: { phoneNumber: PHONE } }),
    ).rejects.toThrow('stop-after-update');
    expect(respelled.phoneVerification.consumeIn).not.toHaveBeenCalled();

    const nameOnly = setup(null);
    await expect(
      nameOnly.reservations.update(ACTOR, 'id', { guest: { guestName: 'Riya S' } }),
    ).rejects.toThrow('stop-after-update');
    expect(nameOnly.phoneVerification.consumeIn).not.toHaveBeenCalled();
  });
});
