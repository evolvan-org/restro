import type { PrismaService } from '../common/database/prisma.service';
import { QrGuestRepository } from './qr-guest.repository';

// REST-143: a guest scanning the QR at a table held for a late booking must see "reserved".
const NOW = new Date('2026-12-09T09:00:00.000Z');
const minutes = (count: number): Date => new Date(NOW.getTime() + count * 60_000);

type Booking = { status: string; reservationAt: Date };

function setup(options: { bookings: Booking[]; graceMinutes?: number; activeOrder?: boolean }) {
  const prisma = {
    restaurantTable: {
      findUnique: jest.fn().mockResolvedValue({
        id: 't3',
        restaurantId: 'r1',
        tableNumber: 'T3',
        mergedIntoTableId: null,
        mergedTables: [],
      }),
    },
    restaurant: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ reservationGraceMinutes: options.graceMinutes ?? 15 }),
    },
    reservation: {
      findFirst: jest.fn(
        ({ where }: { where: { status: string; reservationAt?: { gte: Date; lte: Date } } }) => {
          const found = options.bookings.find(
            (booking) =>
              booking.status === where.status &&
              (!where.reservationAt ||
                (booking.reservationAt >= where.reservationAt.gte &&
                  booking.reservationAt <= where.reservationAt.lte)),
          );
          return Promise.resolve(found ? { id: 'res1', createdByUserId: 'u1', ...found } : null);
        },
      ),
    },
    order: {
      findFirst: jest.fn().mockResolvedValue(options.activeOrder ? { id: 'o1' } : null),
    },
  };
  return new QrGuestRepository(prisma as unknown as PrismaService);
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(NOW);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('QrGuestRepository hold check', () => {
  it('holds the table for a booked guest who is a few minutes late', async () => {
    const repository = setup({ bookings: [{ status: 'BOOKED', reservationAt: minutes(-3) }] });
    await expect(repository.findTableByToken('tok')).resolves.toMatchObject({ onHold: true });
  });

  it('holds the table ahead of a booking inside the lead time', async () => {
    const repository = setup({ bookings: [{ status: 'BOOKED', reservationAt: minutes(45) }] });
    await expect(repository.findTableByToken('tok')).resolves.toMatchObject({ onHold: true });
  });

  it('opens the table once the restaurant’s grace has passed', async () => {
    const repository = setup({
      graceMinutes: 5,
      bookings: [{ status: 'BOOKED', reservationAt: minutes(-6) }],
    });
    await expect(repository.findTableByToken('tok')).resolves.toMatchObject({ onHold: false });
  });

  it('lets the seated party keep ordering even with a late booking on record', async () => {
    const repository = setup({
      bookings: [
        { status: 'BOOKED', reservationAt: minutes(-3) },
        { status: 'SEATED', reservationAt: minutes(-40) },
      ],
    });
    await expect(repository.findTableByToken('tok')).resolves.toMatchObject({ onHold: false });
  });

  it('does not hold a table that has an open order', async () => {
    const repository = setup({
      activeOrder: true,
      bookings: [{ status: 'BOOKED', reservationAt: minutes(-3) }],
    });
    await expect(repository.findTableByToken('tok')).resolves.toMatchObject({ onHold: false });
  });
});
