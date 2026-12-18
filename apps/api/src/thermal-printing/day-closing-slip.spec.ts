import type { DayClosingRecord } from '@rms/api-contract';

import { EMPTY_ATTENTION, EMPTY_TOTALS } from '../day-closing/day-closing.mapper';
import { formatDayClosingSlip } from './thermal-printing.service';

/** A closed day with nothing in it, for the tests below to adjust. */
const EMPTY_DAY_CLOSING: DayClosingRecord = {
  id: '7d3f3c1e-5b0e-4f55-9a52-6f1f6c2a2b11',
  businessDate: '2026-12-13',
  status: 'CLOSED',
  openedAt: '2026-12-12T22:30:00.000Z',
  closedAt: '2026-12-13T23:00:00.000Z',
  closedBy: { id: 'u1', name: 'Asha' },
  expectedCash: '0.00',
  countedCash: '0.00',
  cashVariance: '0.00',
  totals: EMPTY_TOTALS,
  attention: EMPTY_ATTENTION,
  notes: null,
  forceClosed: false,
  overrideReason: null,
  carriedOrders: 0,
  carriedBills: 0,
  legacy: false,
  reopenedAt: null,
  reopenedBy: null,
  reopenReason: null,
  restaurantName: 'Spice Garden',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
};

describe('formatDayClosingSlip', () => {
  const base: DayClosingRecord = EMPTY_DAY_CLOSING;

  it('prints the stored snapshot: date, takings, cash count, GST, tips and who closed it', () => {
    const slip = formatDayClosingSlip({
      ...base,
      totals: {
        ...base.totals,
        bills: { ...base.totals.bills, paidCount: 62, total: '48250.00', gst: '2297.62' },
        methods: { CASH: '21400.00', CARD: '9850.00', UPI: '17000.00' },
        tips: '320.00',
      },
      countedCash: '21280.00',
      cashVariance: '-120.00',
    });
    expect(slip.title).toBe('DAY CLOSING 2026-12-13');
    expect(slip.lines).toEqual([
      'Bills paid: 62',
      'Total sales: 48250.00',
      'Cash expected: 21400.00',
      'Card: 9850.00',
      'UPI: 17000.00',
      'Cash counted: 21280.00',
      'Cash variance: -120.00',
      'GST: 2297.62',
      'Tips: 320.00',
      'Nothing needs attention',
      'Closed by Asha',
      '2026-12-13T23:00:00.000Z',
    ]);
  });

  it('adds one short line per non-zero Needs attention item', () => {
    const slip = formatDayClosingSlip({
      ...base,
      totals: { ...base.totals, bills: { ...base.totals.bills, discount: '150.00' } },
      attention: {
        ...base.attention,
        lossFlags: {
          total: 3,
          byKind: {
            VOID_AFTER_COOKING: 2,
            REPEATED_VOIDS: 0,
            BILL_CANCELLED_AFTER_COOKING: 0,
            LARGE_DISCOUNT: 1,
          },
        },
        openLossCases: 1,
        wasteNeedsReview: 2,
        cancelledBills: 4,
        cashVarianceAlert: true,
        carriedOrders: 1,
      },
      notes: 'Float to the bank',
    });
    const lines = slip.lines.slice(slip.lines.indexOf('NEEDS ATTENTION'));
    expect(lines).toEqual([
      'NEEDS ATTENTION',
      'Cash variance above alert',
      'Loss flag: Voided after cooking: 2',
      'Loss flag: Large discount: 1',
      'Open loss cases: 1',
      'Waste entries needing review: 2',
      'Cancelled bills: 4',
      'Open orders carried to the next day: 1',
      'Discounts given: 150.00',
      'Note: Float to the bank',
      'Closed by Asha',
      '2026-12-13T23:00:00.000Z',
    ]);
  });

  it('says so when a day was closed from history', () => {
    expect(formatDayClosingSlip({ ...base, legacy: true }).lines).toEqual([
      'Closed from history',
      'No reconciliation recorded',
    ]);
  });
});
