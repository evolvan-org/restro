import { ConflictException, NotFoundException } from '@nestjs/common';

import type { Actor } from '../common/auth/authenticated-request';
import type { BillApprovalService } from '../bills/bill-approval.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PhoneVerificationService } from '../phone-verification/phone-verification.service';
import type { ReservationRecord, ReservationsRepository } from './reservations.repository';
import { ReservationsService } from './reservations.service';

const actor: Actor = {
  userId: 'u1',
  restaurantId: 'r1',
  roleId: 'role1',
  role: 'Owner',
  isOwner: true,
  permissions: [],
  emailVerifiedAt: new Date(),
  features: [],
  subscription: null,
};

const record = {
  id: 'res1',
  guestId: 'g1',
  orders: [],
  tableId: 't3',
  captainUserId: null,
  table: null,
  secondaryTables: [],
  createdByUserId: 'u1',
  reservationAt: new Date('2026-12-09T08:58:00.000Z'),
  partySize: 2,
  status: 'NO_SHOW',
  notes: null,
  cancellationReason: null,
  guest: {
    id: 'g1',
    guestName: 'Asha',
    phoneNumber: '9876543210',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  },
  createdAt: new Date('2026-12-09T08:50:00.000Z'),
  updatedAt: new Date('2026-12-09T09:00:00.000Z'),
} as unknown as ReservationRecord;

function setup(result: Awaited<ReturnType<ReservationsRepository['markNoShow']>>) {
  const repository = {
    markNoShow: jest.fn().mockResolvedValue(result),
    cancel: jest.fn().mockResolvedValue({ outcome: 'terminal' }),
  };
  const service = new ReservationsService(
    repository as unknown as ReservationsRepository,
    {} as NotificationsService,
    {} as PhoneVerificationService,
    {} as BillApprovalService,
  );
  return { service, repository };
}

describe('ReservationsService.markNoShow (REST-143)', () => {
  it('returns the NO_SHOW reservation, scoped to the caller’s restaurant', async () => {
    const { service, repository } = setup({ outcome: 'marked', reservation: record });
    const result = await service.markNoShow(actor, 'res1');
    expect(repository.markNoShow).toHaveBeenCalledWith('r1', 'res1', expect.any(Date));
    expect(result).toMatchObject({ id: 'res1', status: 'NO_SHOW', tableId: 't3' });
  });

  it.each([
    ['not-found', NotFoundException, 'Reservation not found'],
    ['not-booked', ConflictException, 'Only booked reservations can be marked as a no-show'],
    ['not-due', ConflictException, 'A future booking cannot be marked as a no-show'],
    ['active-order', ConflictException, 'This reservation has an active order and is being served'],
  ] as const)('maps %s to a clear error', async (outcome, type, message) => {
    const { service } = setup({ outcome });
    const call = service.markNoShow(actor, 'res1');
    await expect(call).rejects.toBeInstanceOf(type);
    await expect(call).rejects.toThrow(message);
  });

  it('treats a no-show as final: it cannot be cancelled afterwards', async () => {
    const { service, repository } = setup({ outcome: 'not-found' });
    await expect(service.cancel(actor, 'res1', {})).rejects.toThrow(
      'Cancelled, completed or no-show reservations cannot be cancelled',
    );
    const allowed = repository.cancel.mock.calls[0]?.[2] as string[];
    expect(allowed).toEqual(['BOOKED', 'SEATED']);
  });
});
