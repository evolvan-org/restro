import { assistantToolOutputSchema } from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import { PrismaService } from '../../common/database/prisma.service';
import { type SeededRestaurant, seedRestaurant } from '../testing/assistant-seed';
import { AssistantToolsRepository } from './assistant-tools.repository';
import { allowedToolDefs, ASSISTANT_TOOLS } from './index';
import { itemPerformance } from './item-performance.tool';
import { reorderInsights } from './reorder-insights.tool';
import { revenueByTable } from './revenue-by-table.tool';
import { salesSummary } from './sales-summary.tool';
import { searchReservations } from './search-reservations.tool';
import { maskPhone, type ToolContext, type ToolResult } from './shared';
import { wasteSummary } from './waste-summary.tool';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

/** A local IST time as an instant. */
const ist = (local: string): Date => new Date(`${local}+05:30`);
const DECEMBER = { from: '2026-12-01', to: '2026-12-11' };

describe('maskPhone', () => {
  it('keeps the first 2 and last 3 digits of the national number', () => {
    expect(maskPhone('+91 98765 43321')).toBe('98xxxxx321');
    expect(maskPhone('9876543321')).toBe('98xxxxx321');
    expect(maskPhone('123')).toBe('xxxxx');
  });
});

describe('tool permissions', () => {
  const actor = (permissions: Permission[], isOwner = false) => ({
    userId: 'u',
    restaurantId: 'r',
    roleId: 'x',
    role: 'Custom',
    isOwner,
    permissions,
    emailVerifiedAt: null,
  });

  it('gives an actor without report:read no sales or menu tools', () => {
    const names = allowedToolDefs(
      actor([Permission.RESERVATION_READ, Permission.STOCK_READ, Permission.ASSISTANT_USE]),
    ).map((def) => def.name);
    expect(names).toEqual(['searchReservations', 'reservationStats', 'findGuest', 'stockLevels']);
  });

  it('gives the owner every tool', () => {
    expect(allowedToolDefs(actor([], true))).toHaveLength(ASSISTANT_TOOLS.length);
    expect(ASSISTANT_TOOLS).toHaveLength(13);
  });
});

describeWithPostgres('Chotu tools in PostgreSQL', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const repo = new AssistantToolsRepository(prisma);
  let a: SeededRestaurant;
  let b: SeededRestaurant;
  const ctx = (seed: SeededRestaurant): ToolContext => ({
    actor: seed.actor,
    timezone: 'Asia/Kolkata',
    today: '2026-12-11',
    repo,
  });

  beforeEach(async () => {
    a = await seedRestaurant(prisma, { name: 'A' });
    b = await seedRestaurant(prisma, { name: 'B' });
  });

  afterEach(async () => {
    await a?.cleanup();
    await b?.cleanup();
  });

  afterAll(() => prisma.$disconnect());

  const valid = (result: ToolResult): ToolResult => {
    expect(assistantToolOutputSchema.safeParse(result).success).toBe(true);
    return result;
  };

  it('only ever returns the caller restaurant’s data', async () => {
    const line = [{ dish: 'Dal Makhani', quantity: 2, price: 250 }];
    await a.paidOrder({ paidAt: ist('2026-12-05T13:00:00'), lines: line });
    await b.paidOrder({ paidAt: ist('2026-12-05T13:00:00'), lines: line });
    await b.paidOrder({ paidAt: ist('2026-12-06T13:00:00'), lines: line });
    await a.reservation({
      createdAt: ist('2026-12-02T10:00:00'),
      reservationAt: ist('2026-12-03T20:00:00'),
    });
    await b.reservation({
      createdAt: ist('2026-12-02T10:00:00'),
      reservationAt: ist('2026-12-03T20:00:00'),
    });
    await b.waste({ item: 'Milk', cost: 90, localDay: '2026-12-04' });

    const sales = valid(await salesSummary.execute(ctx(a), { ...DECEMBER, groupBy: 'day' }));
    expect(sales.summary).toMatchObject({ netSales: 500, bills: 1 });
    const bookings = valid(
      await searchReservations.execute(ctx(a), { dateField: 'created', ...DECEMBER }),
    );
    expect(bookings.summary).toMatchObject({ bookings: 1 });
    const waste = valid(await wasteSummary.execute(ctx(a), DECEMBER));
    expect(waste.summary).toMatchObject({ wasted: 0, entries: 0 });
  });

  it('counts a bill paid at 23:50 IST on that day, not the next', async () => {
    await a.paidOrder({
      paidAt: ist('2026-12-10T23:50:00'),
      lines: [{ dish: 'Dal Makhani', quantity: 1, price: 300 }],
    });
    const tenth = await salesSummary.execute(ctx(a), {
      from: '2026-12-10',
      to: '2026-12-10',
      groupBy: 'day',
    });
    const eleventh = await salesSummary.execute(ctx(a), {
      from: '2026-12-11',
      to: '2026-12-11',
      groupBy: 'day',
    });
    expect(tenth.summary).toMatchObject({ netSales: 300 });
    expect(eleventh.summary).toMatchObject({ netSales: 0 });
  });

  it('tells created-on from visiting-on reservations', async () => {
    await a.reservation({
      createdAt: ist('2025-12-25T11:00:00'),
      reservationAt: ist('2026-01-02T20:00:00'),
    });
    await a.reservation({
      createdAt: ist('2025-12-20T11:00:00'),
      reservationAt: ist('2025-12-25T20:00:00'),
    });
    const christmas = { from: '2025-12-25', to: '2025-12-25' };
    const created = await searchReservations.execute(ctx(a), {
      dateField: 'created',
      ...christmas,
    });
    const visiting = await searchReservations.execute(ctx(a), { dateField: 'visit', ...christmas });
    expect(created.summary).toMatchObject({ bookings: 1 });
    expect(visiting.summary).toMatchObject({ bookings: 1 });
    const createdRows = created.cards[1];
    expect(createdRows?.kind === 'table' && createdRows.rows[0]?.visit).toBe('2026-01-02T20:00');
  });

  it('masks phones in cards and keeps them out of the summary', async () => {
    await a.reservation({
      guestName: 'Rohan Mehta',
      phone: '+919876543321',
      createdAt: ist('2026-12-02T10:00:00'),
      reservationAt: ist('2026-12-03T20:00:00'),
    });
    const result = await searchReservations.execute(ctx(a), { dateField: 'visit', ...DECEMBER });
    const table = result.cards[1];
    expect(table?.kind === 'table' && table.rows[0]).toMatchObject({
      guest: 'Rohan',
      phone: '98xxxxx321',
    });
    const summary = JSON.stringify(result.summary);
    expect(summary).not.toMatch(/987654|43321|98xxxxx321/);
    expect(summary).not.toContain('Mehta');
  });

  it('leaves voided quantities out of dish stats', async () => {
    await a.paidOrder({
      paidAt: ist('2026-12-05T13:00:00'),
      lines: [
        { dish: 'Dal Makhani', quantity: 3, voided: 1, price: 200 },
        { dish: 'Butter Naan', quantity: 1, voided: 1, price: 50 },
      ],
    });
    const result = await itemPerformance.execute(ctx(a), {
      ...DECEMBER,
      sortBy: 'quantity',
      direction: 'top',
      limit: 10,
    });
    expect(result.summary.rows).toEqual([
      { label: 'Dal Makhani', quantity: 2, revenue: 400, sharePct: 100 },
    ]);
  });

  it('computes the three re-order metrics', async () => {
    const naan = { dish: 'Butter Naan', quantity: 2, price: 50 };
    const dal = { dish: 'Dal Makhani', quantity: 1, price: 250 };
    // Naan on two KOTs of one visit (again), dal on one KOT.
    const first = await a.paidOrder({
      paidAt: ist('2026-12-02T13:00:00'),
      lines: [naan, dal, { ...naan }],
      kots: [[0, 1], [2]],
    });
    // One KOT with quantity 2 does not count as "again".
    await a.paidOrder({
      paidAt: ist('2026-12-03T13:00:00'),
      lines: [{ dish: 'Paneer Tikka', quantity: 2, price: 300 }],
      kots: [[0]],
    });
    // The same guest has dal on two visits: once via a reservation, once via QR.
    const booking = await a.reservation({
      createdAt: ist('2026-12-01T10:00:00'),
      reservationAt: ist('2026-12-02T12:30:00'),
      status: 'COMPLETED',
    });
    await prisma.order.update({
      where: { id: first.orderId },
      data: { reservationId: booking.id },
    });
    const second = await a.paidOrder({
      paidAt: ist('2026-12-06T13:00:00'),
      lines: [dal],
      kots: [[0]],
    });
    await a.qrGuestOnOrder(second.orderId, booking.guestId);

    const result = valid(await reorderInsights.execute(ctx(a), { ...DECEMBER, limit: 8 }));
    expect(result.summary.againSameVisitPct).toEqual([
      { label: 'Butter Naan', value: 100, visits: 1 },
    ]);
    expect(result.summary.repeatGuests).toEqual([{ label: 'Dal Makhani', value: 1 }]);
    expect(result.summary.topSellers).toEqual(
      expect.arrayContaining([{ label: 'Butter Naan', value: 4 }]),
    );
  });

  it('excludes disputed waste and compares with the previous period', async () => {
    await a.waste({ item: 'Milk', cost: 200, localDay: '2026-12-10' });
    await a.waste({ item: 'Milk', cost: 999, localDay: '2026-12-10', status: 'DISPUTED' });
    await a.waste({ item: 'Rice', cost: 100, localDay: '2026-12-11' });
    await a.waste({ item: 'Rice', cost: 150, localDay: '2026-12-08' }); // the previous 2-day window
    await a.waste({ item: 'Rice', cost: 50, localDay: '2026-12-09' });
    const result = valid(
      await wasteSummary.execute(ctx(a), { from: '2026-12-10', to: '2026-12-11' }),
    );
    expect(result.summary).toMatchObject({ wasted: 300, entries: 2, changePct: 50 });
  });

  it('builds the revenue-by-table insight', async () => {
    await a.paidOrder({
      tableIndex: 1,
      paidAt: ist('2026-12-04T13:00:00'),
      guestCount: 1,
      lines: [{ dish: 'Dal Makhani', quantity: 3, price: 100 }],
    });
    await a.paidOrder({
      tableIndex: 0,
      paidAt: ist('2026-12-04T14:00:00'),
      guestCount: 3,
      lines: [{ dish: 'Dal Makhani', quantity: 1, price: 100 }],
    });
    const result = valid(await revenueByTable.execute(ctx(a), { ...DECEMBER, groupBy: 'table' }));
    expect(result.summary.insight).toBe('T2 brought 75% of revenue from 25% of covers');
  });

  it('refuses ranges over 366 days', async () => {
    const result = await salesSummary.execute(ctx(a), {
      from: '2025-01-01',
      to: '2026-12-11',
      groupBy: 'month',
    });
    expect(result).toEqual({ cards: [], followUps: [], summary: { error: 'RANGE_TOO_LONG' } });
  });
});
