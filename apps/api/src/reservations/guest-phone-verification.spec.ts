import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@rms/db';

import { BillApprovalService } from '../bills/bill-approval.service';
import type { BillsRepository } from '../bills/bills.repository';
import type { Actor } from '../common/auth/authenticated-request';
import type { RateLimitService } from '../common/rate-limit/rate-limit.service';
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

function context(): ReservationTableContext {
  return {
    tx: TX,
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

function setup() {
  const ctx = context();
  const phoneVerification = { consumeIn: jest.fn().mockResolvedValue(VERIFIED_AT) };
  const approval = { approve: jest.fn().mockResolvedValue('manager') };
  const decisions: unknown[] = [];
  const updates: unknown[] = [];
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
          update: jest.fn((data: unknown, guestUpdate: unknown) => {
            updates.push(data);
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
    approval as unknown as BillApprovalService,
  );
  const walkIns = new WalkInsService(repository as unknown as ReservationsRepository, reservations);
  return {
    reservations,
    walkIns,
    repository,
    phoneVerification,
    approval,
    decisions,
    updates,
    guestUpdates,
  };
}

const booking = {
  guestName: 'Riya',
  phoneNumber: PHONE,
  partySize: 2,
  reservationAt: new Date(Date.now() + 86_400_000).toISOString(),
  phoneVerificationToken: TOKEN,
  secondaryTableIds: [],
};

const walkIn = {
  guestName: 'Riya',
  phoneNumber: PHONE,
  partySize: 2,
  tableId: '7c9e6679-7425-40de-944b-e07fc1f90ae9',
  secondaryTableIds: [],
};

describe('guest phone verification for reservations and walk-ins (REST-116)', () => {
  it('spends a GUEST_INTAKE proof for a new guest and records when it was verified', async () => {
    const { reservations, phoneVerification, decisions } = setup();
    await expect(reservations.create(ACTOR, booking)).rejects.toThrow('stop-after-validate');
    expect(phoneVerification.consumeIn).toHaveBeenCalledWith(
      TX,
      { purpose: 'GUEST_INTAKE', restaurantId: 'r1' },
      PHONE,
      TOKEN,
    );
    expect(decisions[0]).toEqual({
      captainUserId: null,
      phoneVerifiedAt: VERIFIED_AT,
      phoneApprovedByUserId: null,
    });
  });

  it('needs a new code on every visit, whatever the guest verified before', async () => {
    const { walkIns, phoneVerification, approval, decisions } = setup();
    await expect(walkIns.create(ACTOR, walkIn)).rejects.toThrow('stop-after-validate');
    expect(phoneVerification.consumeIn).toHaveBeenCalledWith(
      TX,
      { purpose: 'GUEST_INTAKE', restaurantId: 'r1' },
      PHONE,
      undefined,
    );
    expect(approval.approve).not.toHaveBeenCalled();
    expect(decisions[0]).toEqual({
      captainUserId: 'cap',
      attach: null,
      phoneVerifiedAt: VERIFIED_AT,
      phoneApprovedByUserId: null,
    });
  });

  it('continues without a code when a manager approves with their PIN', async () => {
    const { reservations, walkIns, phoneVerification, approval, decisions } = setup();
    const phoneOverride = { approval: { email: 'manager@example.test', pin: '1234' } };
    await expect(walkIns.create(ACTOR, { ...walkIn, phoneOverride })).rejects.toThrow(
      'stop-after-validate',
    );
    await expect(
      reservations.create(ACTOR, { ...booking, phoneVerificationToken: undefined, phoneOverride }),
    ).rejects.toThrow('stop-after-validate');
    expect(approval.approve).toHaveBeenCalledWith(
      ACTOR,
      phoneOverride.approval,
      'reservation:approve-unverified',
    );
    expect(phoneVerification.consumeIn).not.toHaveBeenCalled();
    for (const decision of decisions) {
      expect(decision).toMatchObject({ phoneVerifiedAt: null, phoneApprovedByUserId: 'manager' });
    }
  });

  it('asks for no PIN from someone who holds the approval permission', async () => {
    const { repository, phoneVerification, decisions } = setup();
    const withRealApproval = new ReservationsService(
      repository as unknown as ReservationsRepository,
      {} as NotificationsService,
      phoneVerification as unknown as PhoneVerificationService,
      new BillApprovalService({} as BillsRepository, {} as RateLimitService),
    );
    const input = { ...booking, phoneVerificationToken: undefined, phoneOverride: {} };
    const holder = { ...ACTOR, permissions: ['reservation:approve-unverified'] } as Actor;
    await expect(withRealApproval.create(holder, input)).rejects.toThrow('stop-after-validate');
    expect(decisions[0]).toMatchObject({ phoneVerifiedAt: null, phoneApprovedByUserId: 'u1' });

    const other = { ...ACTOR, permissions: ['reservation:write'] } as Actor;
    await expect(withRealApproval.create(other, input)).rejects.toMatchObject({
      response: { code: 'APPROVAL_REQUIRED' },
    });
  });

  it('saves nothing when the PIN is refused', async () => {
    const { reservations, walkIns, repository, approval } = setup();
    approval.approve.mockRejectedValue(new ForbiddenException('Manager email or PIN is incorrect'));
    const phoneOverride = { approval: { email: 'manager@example.test', pin: '0000' } };
    await expect(walkIns.create(ACTOR, { ...walkIn, phoneOverride })).rejects.toThrow(/PIN/);
    await expect(
      reservations.create(ACTOR, { ...booking, phoneVerificationToken: undefined, phoneOverride }),
    ).rejects.toThrow(/PIN/);
    expect(repository.createWalkIn).not.toHaveBeenCalled();
    expect(repository.createBooking).not.toHaveBeenCalled();
  });

  it('uses the code when both a code and an override are sent', async () => {
    const { reservations, approval, decisions } = setup();
    await expect(reservations.create(ACTOR, { ...booking, phoneOverride: {} })).rejects.toThrow(
      'stop-after-validate',
    );
    expect(approval.approve).not.toHaveBeenCalled();
    expect(decisions[0]).toMatchObject({
      phoneVerifiedAt: VERIFIED_AT,
      phoneApprovedByUserId: null,
    });
  });

  it('clears the old verification when a new number is approved without a code', async () => {
    const { reservations, phoneVerification, updates, guestUpdates } = setup();
    await expect(
      reservations.update(ACTOR, 'id', {
        guest: { phoneNumber: '+919999999999' },
        phoneOverride: {},
      }),
    ).rejects.toThrow('stop-after-update');
    expect(phoneVerification.consumeIn).not.toHaveBeenCalled();
    expect(updates[0]).toEqual({
      guestPhoneVerifiedAt: null,
      guestPhoneApprovedByUserId: 'manager',
    });
    expect(guestUpdates[0]).toEqual({ phoneNumber: '+919999999999', phoneVerifiedAt: null });
  });

  it('does not save when the proof is refused', async () => {
    const { reservations, phoneVerification } = setup();
    phoneVerification.consumeIn.mockRejectedValue(new Error('verify first'));
    await expect(reservations.create(ACTOR, booking)).rejects.toThrow('verify first');
  });

  it('asks again only when an edit changes the number', async () => {
    const changed = setup();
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
    expect(changed.updates[0]).toEqual({
      guestPhoneVerifiedAt: VERIFIED_AT,
      guestPhoneApprovedByUserId: null,
    });
    expect(changed.guestUpdates[0]).toEqual({
      phoneNumber: '+919999999999',
      phoneVerifiedAt: VERIFIED_AT,
    });

    // Stored as "98765 43210": the same number in E.164 only fixes its spelling.
    const respelled = setup();
    await expect(
      respelled.reservations.update(ACTOR, 'id', { guest: { phoneNumber: PHONE } }),
    ).rejects.toThrow('stop-after-update');
    expect(respelled.phoneVerification.consumeIn).not.toHaveBeenCalled();

    const nameOnly = setup();
    await expect(
      nameOnly.reservations.update(ACTOR, 'id', { guest: { guestName: 'Riya S' } }),
    ).rejects.toThrow('stop-after-update');
    expect(nameOnly.phoneVerification.consumeIn).not.toHaveBeenCalled();
  });
});
