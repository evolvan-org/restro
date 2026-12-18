import type { GuestStatisticsRow } from '@rms/api-contract';

import { daysSince, formatCount, rowDetail, rowMetric } from './guest-view';

const row: GuestStatisticsRow = {
  id: '3b241101-e2bb-4255-8caf-4136c566a962',
  guestName: 'Kabir Malhotra',
  phoneNumber: '+915550000107',
  spend: '92400.00',
  visits: 14,
  averageBill: '6600.00',
  lastVisitAt: '2026-09-28T10:00:00.000Z',
  noShows: 0,
  cancellations: 1,
};

describe('guest view helpers', () => {
  it('pluralises counts', () => {
    expect(formatCount(1, 'cancellation')).toBe('1 cancellation');
    expect(formatCount(2, 'cancellation')).toBe('2 cancellations');
  });

  it('counts whole restaurant-local days', () => {
    const now = new Date('2026-12-16T20:00:00Z');
    expect(daysSince('2026-12-14T10:00:00Z', 'UTC', now)).toBe(2);
    // 20:00Z is already the 17th in Kolkata.
    expect(daysSince('2026-12-14T10:00:00Z', 'Asia/Kolkata', now)).toBe(3);
  });

  it('picks the headline metric for each view', () => {
    expect(rowMetric('MOST_FREQUENT', row, 'INR')).toEqual({ value: '14', caption: 'Visits' });
    expect(rowMetric('NO_SHOWS', row, 'INR')).toEqual({ value: '0', caption: 'No-shows' });
    expect(rowMetric('LAPSED', row, 'INR').caption).toBe('Lifetime spend');
  });

  it('highlights days since the last visit for lapsed regulars', () => {
    expect(rowDetail('LAPSED', row, 'UTC', 'INR').emphasis).toBe(true);
    expect(rowDetail('TOP_SPENDERS', row, 'UTC', 'INR')).toEqual({
      text: 'Last visit 28 Sept',
      emphasis: false,
    });
  });
});
