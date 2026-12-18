import { guestRangeQuerySchema, guestStatisticsQuerySchema } from '@rms/api-contract';

describe('guest statistics query contract', () => {
  it('rejects a preset together with dates', () => {
    const result = guestStatisticsQuerySchema.safeParse({
      preset: 'last30',
      from: '2026-12-01',
      to: '2026-12-10',
    });

    expect(result.success).toBe(false);
  });

  it('rejects a single date', () => {
    expect(guestRangeQuerySchema.safeParse({ from: '2026-12-01' }).success).toBe(false);
    expect(guestRangeQuerySchema.safeParse({ to: '2026-12-01' }).success).toBe(false);
  });

  it('rejects an end date before the start date', () => {
    expect(guestRangeQuerySchema.safeParse({ from: '2026-12-10', to: '2026-12-01' }).success).toBe(
      false,
    );
  });

  it('accepts no dates (all time) and defaults the view and page', () => {
    const result = guestStatisticsQuerySchema.safeParse({});

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ view: 'TOP_SPENDERS', page: 1 });
  });

  it('rejects an unknown view', () => {
    expect(guestStatisticsQuerySchema.safeParse({ view: 'BEST' }).success).toBe(false);
  });

  it('trims the search term', () => {
    expect(guestStatisticsQuerySchema.parse({ search: '  Aarav ' }).search).toBe('Aarav');
  });
});
