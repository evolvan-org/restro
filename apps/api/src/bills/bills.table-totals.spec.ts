import { NotFoundException } from '@nestjs/common';
import { billListQuerySchema, billTotalsQuerySchema } from '@rms/api-contract';
import { resolveDateRangePreset, todayInTimeZone } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import type { RateLimitService } from '../common/rate-limit/rate-limit.service';
import type { EmailService } from '../email/email.service';
import type { LossFlagService } from '../loss/loss-flag.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { BillApprovalService } from './bill-approval.service';
import type { BillsRepository, ResolvedLocalRange, TableTotalsRow } from './bills.repository';
import { BillsService } from './bills.service';

const stubWa = { sendBillPaidReceipt: jest.fn() } as unknown as WhatsAppService;
const stubWaRepo = {
  findByRestaurant: jest.fn(),
  findRestaurantName: jest.fn(),
  createMessage: jest.fn(),
  findMessagesForBill: jest.fn(),
} as unknown as WhatsAppSettingsRepository;

const actor = { userId: 'u1', restaurantId: 'r1', role: 'MANAGER' } as unknown as Actor;
const range: ResolvedLocalRange = {
  from: '2026-01-04',
  to: '2026-11-30',
  timezone: 'Asia/Kolkata',
  currency: 'INR',
};

function row(overrides: Partial<TableTotalsRow>): TableTotalsRow {
  return {
    tableId: 't1',
    tableNumber: 'T1',
    isActive: true,
    capacity: 4,
    sectionId: 's1',
    sectionName: 'Main',
    sectionSortOrder: 0,
    paidTotal: '0.00',
    paidCount: 0,
    pendingTotal: '0.00',
    pendingCount: 0,
    cancelledCount: 0,
    ...overrides,
  };
}

function setup(rows: TableTotalsRow[]): { service: BillsService; tableTotals: jest.Mock } {
  const tableTotals = jest.fn().mockResolvedValue({ range, rows });
  const repository = { tableTotals } as unknown as BillsRepository;
  const qrRealtime = { publish: jest.fn() } as unknown as QrRealtimePublisher;
  const flags = {} as unknown as LossFlagService;
  return {
    service: new BillsService(
      repository,
      qrRealtime,
      flags,
      stubWa,
      stubWaRepo,
      {} as BillApprovalService,
      { consume: jest.fn() } as unknown as RateLimitService,
      { send: jest.fn() } as unknown as EmailService,
    ),
    tableTotals,
  };
}

describe('BillsService.tableTotals', () => {
  it('groups tables by section and sums with exact decimals', async () => {
    const { service } = setup([
      row({
        tableId: 't1',
        paidTotal: '0.10',
        paidCount: 1,
        pendingTotal: '5.00',
        pendingCount: 1,
        cancelledCount: 2,
      }),
      row({ tableId: 't2', tableNumber: 'T2', paidTotal: '0.20', paidCount: 2 }),
      row({
        tableId: 't3',
        tableNumber: 'P1',
        sectionId: 's2',
        sectionName: 'Patio',
        paidTotal: '1234567.89',
        paidCount: 3,
      }),
    ]);

    const result = await service.tableTotals(actor, { from: '2026-01-04', to: '2026-11-30' });

    expect(result.sections.map((section) => [section.id, section.tables.length])).toEqual([
      ['s1', 2],
      ['s2', 1],
    ]);
    expect(result.sections[0]?.totals).toEqual({
      paidTotal: '0.30',
      paidCount: 3,
      pendingTotal: '5.00',
      pendingCount: 1,
      cancelledCount: 2,
    });
    expect(result.totals).toEqual({
      paidTotal: '1234568.19',
      paidCount: 6,
      pendingTotal: '5.00',
      pendingCount: 1,
      cancelledCount: 2,
    });
    expect(result).toMatchObject({
      range: { from: '2026-01-04', to: '2026-11-30', allTime: false },
      timezone: 'Asia/Kolkata',
      currency: 'INR',
    });
  });

  it('flags all time and echoes the server-resolved range when no dates are given', async () => {
    const { service, tableTotals } = setup([]);
    const result = await service.tableTotals(actor, {});
    expect(tableTotals).toHaveBeenCalledWith('r1', {});
    expect(result.range).toEqual({ from: '2026-01-04', to: '2026-11-30', allTime: true });
    expect(result.totals.paidTotal).toBe('0.00');
    expect(result.sections).toEqual([]);
  });

  it('is not all time when a preset is given', async () => {
    const { service } = setup([]);
    const result = await service.tableTotals(actor, { preset: 'last30' });
    expect(result.range.allTime).toBe(false);
  });

  it('404s for an unknown table id', async () => {
    const { service } = setup([]);
    await expect(
      service.tableTotals(actor, { tableId: '00000000-0000-4000-8000-000000000000' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('bill date-range query schemas', () => {
  it.each([billTotalsQuerySchema, billListQuerySchema])(
    'accept both dates or neither',
    (schema) => {
      expect(schema.safeParse({}).success).toBe(true);
      expect(schema.safeParse({ from: '2026-11-01', to: '2026-11-01' }).success).toBe(true);
    },
  );

  it.each([billTotalsQuerySchema, billListQuerySchema])(
    'reject a one-sided or reversed range',
    (schema) => {
      expect(schema.safeParse({ from: '2026-11-01' }).success).toBe(false);
      expect(schema.safeParse({ to: '2026-11-01' }).success).toBe(false);
      expect(schema.safeParse({ from: '2026-11-02', to: '2026-11-01' }).success).toBe(false);
    },
  );

  it('accepts a preset alone but not combined with dates', () => {
    expect(billTotalsQuerySchema.safeParse({ preset: 'last7' }).success).toBe(true);
    expect(billTotalsQuerySchema.safeParse({ preset: 'allTime' }).success).toBe(false);
    expect(
      billTotalsQuerySchema.safeParse({ preset: 'today', from: '2026-11-01', to: '2026-11-02' })
        .success,
    ).toBe(false);
  });

  it('places no cap on the span (all time can exceed the 92-day report limit)', () => {
    expect(billTotalsQuerySchema.safeParse({ from: '2020-01-01', to: '2026-11-30' }).success).toBe(
      true,
    );
  });
});

describe('date-range presets', () => {
  it('resolves presets across a month boundary', () => {
    expect(resolveDateRangePreset('today', '2026-03-01')).toEqual({
      from: '2026-03-01',
      to: '2026-03-01',
    });
    expect(resolveDateRangePreset('yesterday', '2026-03-01')).toEqual({
      from: '2026-02-28',
      to: '2026-02-28',
    });
    expect(resolveDateRangePreset('last7', '2026-03-03')).toEqual({
      from: '2026-02-25',
      to: '2026-03-03',
    });
    expect(resolveDateRangePreset('last30', '2026-03-01')).toEqual({
      from: '2026-01-31',
      to: '2026-03-01',
    });
    expect(resolveDateRangePreset('thisMonth', '2026-03-17')).toEqual({
      from: '2026-03-01',
      to: '2026-03-17',
    });
    expect(resolveDateRangePreset('allTime', '2026-03-17')).toBeNull();
    expect(resolveDateRangePreset('custom', '2026-03-17')).toBeNull();
  });

  it('computes today in the restaurant timezone, not UTC', () => {
    // 19:00 UTC is already the next day in Kolkata (UTC+5:30).
    const now = new Date('2026-11-30T19:00:00Z');
    expect(todayInTimeZone('UTC', now)).toBe('2026-11-30');
    expect(todayInTimeZone('Asia/Kolkata', now)).toBe('2026-12-01');
  });
});
