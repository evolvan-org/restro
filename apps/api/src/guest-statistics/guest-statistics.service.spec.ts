import { NotFoundException } from '@nestjs/common';
import type { GuestStatisticsQuery } from '@rms/api-contract';

import type { Actor } from '../common/auth/authenticated-request';
import type { GuestStatisticsRepository } from './guest-statistics.repository';
import { GuestStatisticsService, repeatRatePercent } from './guest-statistics.service';

const actor = { restaurantId: 'restaurant-1' } as Actor;
const range = {
  from: '2026-11-17',
  to: '2026-12-16',
  startAt: new Date('2026-11-17T00:00:00Z'),
  endAt: new Date('2026-12-17T00:00:00Z'),
  timezone: 'Asia/Kolkata',
  currency: 'INR',
};

function serviceWith(repository: Partial<jest.Mocked<GuestStatisticsRepository>>) {
  return new GuestStatisticsService(repository as unknown as GuestStatisticsRepository);
}

describe('repeatRatePercent', () => {
  it('is null when nobody visited', () => {
    expect(repeatRatePercent(0, 0)).toBeNull();
  });

  it('rounds returning ÷ active to one decimal', () => {
    expect(repeatRatePercent(124, 86)).toBe(69.4);
    expect(repeatRatePercent(3, 3)).toBe(100);
    expect(repeatRatePercent(5, 0)).toBe(0);
  });
});

describe('GuestStatisticsService', () => {
  it('derives returning guests and the repeat rate in the summary', async () => {
    const service = serviceWith({
      summary: jest.fn().mockResolvedValue({
        range,
        summary: { activeGuests: 4, newGuests: 1, guestSpend: '900.00', unlinkedSales: '100.00' },
      }),
    });

    await expect(service.summary(actor, {})).resolves.toMatchObject({
      activeGuests: 4,
      newGuests: 1,
      returningGuests: 3,
      repeatRatePercent: 75,
      unlinkedSales: '100.00',
    });
  });

  it('returns a null repeat rate when there were no guests', async () => {
    const service = serviceWith({
      summary: jest.fn().mockResolvedValue({
        range,
        summary: { activeGuests: 0, newGuests: 0, guestSpend: '0.00', unlinkedSales: '0.00' },
      }),
    });

    await expect(service.summary(actor, {})).resolves.toMatchObject({
      returningGuests: 0,
      repeatRatePercent: null,
    });
  });

  it('builds page meta from the total and serialises dates', async () => {
    const lastVisitAt = new Date('2026-12-14T10:00:00Z');
    const service = serviceWith({
      list: jest.fn().mockResolvedValue({
        range,
        total: 45,
        rows: [
          {
            id: 'guest-1',
            guestName: 'Aarav Sharma',
            phoneNumber: '+915550000101',
            spend: '100.00',
            visits: 1,
            averageBill: '100.00',
            lastVisitAt,
            noShows: 0,
            cancellations: 0,
          },
        ],
      }),
    });

    const result = await service.list(actor, {
      page: 2,
      pageSize: 20,
      view: 'TOP_SPENDERS',
    } as GuestStatisticsQuery);

    expect(result.meta).toEqual({ page: 2, pageSize: 20, total: 45, totalPages: 3 });
    expect(result.data[0]?.lastVisitAt).toBe(lastVisitAt.toISOString());
    expect(result.range).toEqual({ from: '2026-11-17', to: '2026-12-16' });
  });

  it('returns 404 for a guest that is missing or belongs to another restaurant', async () => {
    const service = serviceWith({ detail: jest.fn().mockResolvedValue(null) });

    await expect(service.detail(actor, 'guest-1')).rejects.toThrow(
      new NotFoundException('Guest not found'),
    );
  });
});
