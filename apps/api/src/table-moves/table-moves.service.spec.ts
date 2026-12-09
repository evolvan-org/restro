import { BadRequestException, ConflictException } from '@nestjs/common';

import type { Actor } from '../common/auth/authenticated-request';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { MoveParty, MoveTableRecord, TableMovesRepository } from './table-moves.repository';
import { resolveCaptain, TableMovesService, unavailableReason } from './table-moves.service';

const seated = { kind: 'SEATED' as const, partySize: 4, windowStart: new Date() };
const booked = { kind: 'BOOKED' as const, partySize: 4, windowStart: new Date() };
const status = (code: string) => ({ capacity: 4, isActive: true, currentStatus: { code } });
const clash = {
  tableId: 't7',
  guestName: 'Gupta',
  partySize: 4,
  reservationAt: new Date(),
  status: 'BOOKED' as const,
};

describe('unavailableReason', () => {
  it('needs an AVAILABLE table for a seated party', () => {
    expect(unavailableReason(status('OCCUPIED'), seated, null, false)?.reason).toBe('OCCUPIED');
    expect(unavailableReason(status('NEEDS_CLEANING'), seated, null, false)?.reason).toBe(
      'NEEDS_CLEANING',
    );
    expect(unavailableReason(status('RESERVED'), seated, clash, false)?.reason).toBe(
      'BOOKING_CLASH',
    );
    expect(unavailableReason(status('AVAILABLE'), seated, null, true)?.reason).toBe(
      'QR_SESSION_OPEN',
    );
    expect(unavailableReason(status('AVAILABLE'), seated, null, false)).toBeNull();
  });

  it('ignores the current status for a booked party, checking only window and capacity', () => {
    expect(unavailableReason(status('OCCUPIED'), booked, null, false)).toBeNull();
    expect(unavailableReason(status('OCCUPIED'), booked, clash, false)?.reason).toBe(
      'BOOKING_CLASH',
    );
  });

  it('rejects a table too small for the party, and skips the check when the size is unknown', () => {
    const small = { ...status('AVAILABLE'), capacity: 2 };
    expect(unavailableReason(small, seated, null, false)?.reason).toBe('TOO_SMALL');
    expect(unavailableReason(small, { ...seated, partySize: null }, null, false)).toBeNull();
  });
});

describe('resolveCaptain', () => {
  it("hands the party to the destination table's captain", () => {
    expect(resolveCaptain('meera', 'anil')).toEqual({
      captainUserId: 'anil',
      captainChanged: true,
      assignTableCaptain: false,
    });
  });

  it('keeps the current captain, and gives them the table, when the destination has none', () => {
    expect(resolveCaptain('meera', null)).toEqual({
      captainUserId: 'meera',
      captainChanged: false,
      assignTableCaptain: true,
    });
  });

  it('is not a handoff when the same captain owns both tables', () => {
    expect(resolveCaptain('meera', 'meera').captainChanged).toBe(false);
  });
});

describe('TableMovesService.moveSeated', () => {
  const actor = { restaurantId: 'r1', userId: 'manager' } as Actor;
  const table = (id: string, number: string, captainUserId: string | null): MoveTableRecord => ({
    id,
    tableNumber: number,
    capacity: 4,
    isActive: true,
    captainUserId,
    section: { id: 's1', name: 'Main hall', sortOrder: 0 },
    currentStatus: { code: 'AVAILABLE', name: 'Available' },
    captain: captainUserId ? { id: captainUserId, name: captainUserId } : null,
  });

  function setup(destinationCaptain: string | null) {
    const fromTable = table('t4', 'T4', 'meera');
    const destination = table('t9', 'T9', destinationCaptain);
    const party: MoveParty = {
      kind: 'SEATED',
      fromTable,
      reservation: {
        id: 'res1',
        tableId: 't4',
        captainUserId: 'meera',
        status: 'SEATED',
        partySize: 4,
        reservationAt: new Date(),
        updatedAt: new Date(),
        guest: { guestName: 'Sharma' },
        captain: { id: 'meera', name: 'Meera' },
      },
      order: { id: 'o1', reservationId: 'res1', guestCount: 4, openedAt: new Date(), itemCount: 3 },
      session: { id: 'qs1', reservationId: 'res1', guestCount: 3, roundCount: 1 },
    };
    const repository = {
      findSeatedParty: jest.fn().mockResolvedValue(party),
      findTable: jest.fn().mockResolvedValue(destination),
      findClashes: jest.fn().mockResolvedValue([]),
      findTablesWithOpenSession: jest.fn().mockResolvedValue(new Set()),
      findUserName: jest.fn((_: string, id: string | null) =>
        Promise.resolve(id === 'meera' ? 'Meera' : id === 'anil' ? 'Anil K.' : null),
      ),
      moveSeated: jest.fn(
        async (
          _r: string,
          _f: string,
          _w: unknown,
          check: (p: MoveParty, d: MoveTableRecord, tx: unknown) => Promise<void>,
        ) => {
          await check(party, destination, {});
          return {
            party,
            fromTable: {
              ...fromTable,
              currentStatus: { code: 'NEEDS_CLEANING', name: 'Needs cleaning' },
            },
            toTable: { ...destination, currentStatus: { code: 'OCCUPIED', name: 'Occupied' } },
            sessionIds: ['qs1'],
            qrGuestsMoved: 3,
          };
        },
      ),
    };
    const notifications = { deliver: jest.fn().mockResolvedValue(undefined) };
    const realtime = { publish: jest.fn().mockResolvedValue(undefined) };
    const service = new TableMovesService(
      repository as unknown as TableMovesRepository,
      notifications as unknown as NotificationsService,
      realtime as unknown as QrRealtimePublisher,
    );
    return { service, repository, notifications, realtime, destination };
  }

  it('hands off to the new captain, notifies both captains and tells the guest phones', async () => {
    const { service, repository, notifications, realtime } = setup('anil');
    const response = await service.moveSeated(actor, 't4', { toTableId: 't9', reason: 'Noise' });

    expect(repository.moveSeated).toHaveBeenCalledWith(
      'r1',
      't4',
      expect.objectContaining({
        captainUserId: 'anil',
        assignTableCaptain: false,
        previousCaptainUserId: 'meera',
        reason: 'Noise',
      }),
      expect.any(Function),
    );
    expect(response).toMatchObject({
      kind: 'SEATED',
      orderId: 'o1',
      captainChanged: true,
      captain: { id: 'anil', name: 'Anil K.' },
      previousCaptain: { id: 'meera', name: 'Meera' },
      fromTable: { status: { code: 'NEEDS_CLEANING' } },
      toTable: { status: { code: 'OCCUPIED' } },
      qrGuestsMoved: 3,
    });
    expect(realtime.publish).toHaveBeenCalledWith('r1', ['qs1'], {
      kind: 'table.moved',
      tableId: 't9',
    });
    expect(notifications.deliver).toHaveBeenCalledTimes(2);
    expect(notifications.deliver.mock.calls[0][1]).toEqual(['anil']);
    expect(notifications.deliver.mock.calls[0][2].title).toBe('Table T9 is now yours');
    expect(notifications.deliver.mock.calls[1][1]).toEqual(['meera']);
  });

  it('keeps the captain and sends no notification when the new table has no captain', async () => {
    const { service, repository, notifications } = setup(null);
    const response = await service.moveSeated(actor, 't4', { toTableId: 't9' });
    expect(repository.moveSeated.mock.calls[0][2]).toMatchObject({
      captainUserId: 'meera',
      assignTableCaptain: true,
      reason: null,
    });
    expect(response.captainChanged).toBe(false);
    expect(notifications.deliver).not.toHaveBeenCalled();
  });

  it('fails cleanly with 409 when the destination is occupied', async () => {
    const { service, destination } = setup('anil');
    destination.currentStatus = { code: 'OCCUPIED', name: 'Occupied' };
    await expect(service.moveSeated(actor, 't4', { toTableId: 't9' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('fails with 400 when the destination is too small', async () => {
    const { service, destination } = setup('anil');
    destination.capacity = 2;
    await expect(service.moveSeated(actor, 't4', { toTableId: 't9' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses to move a party onto its own table', async () => {
    const { service } = setup('anil');
    await expect(service.moveSeated(actor, 't4', { toTableId: 't4' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses when the destination captain changed while the user was choosing', async () => {
    const { service, repository, destination } = setup('anil');
    repository.findTable.mockResolvedValueOnce({ ...destination, captainUserId: 'rhea' });
    await expect(service.moveSeated(actor, 't4', { toTableId: 't9' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
