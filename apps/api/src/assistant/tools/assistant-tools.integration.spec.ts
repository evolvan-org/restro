import { assistantToolOutputSchema } from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import { PrismaService } from '../../common/database/prisma.service';
import { type SeededRestaurant, seedRestaurant } from '../testing/assistant-seed';
import { AssistantToolsRepository } from './assistant-tools.repository';
import { dishes } from './data/dishes.dataset';
import { reservations } from './data/reservations.dataset';
import { sales } from './data/sales.dataset';
import { voidsAndLoss } from './data/voids-and-loss.dataset';
import { waste } from './data/waste.dataset';
import { closestNames, matchNames } from './dataset';
import { allowedToolDefs, ASSISTANT_TOOLS } from './index';
import { type AssistantToolDef, maskPhone, type ToolContext, type ToolResult } from './shared';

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

describe('name filters', () => {
  const names = ['Chicken Biryani', 'Veg Dum Biryani', 'Butter Naan', 'Dal Makhani'];

  it('matches partial names, then every word', () => {
    expect(matchNames('biryani', names)).toEqual(['Chicken Biryani', 'Veg Dum Biryani']);
    expect(matchNames('dum veg', names)).toEqual(['Veg Dum Biryani']);
    expect(matchNames('biryni', names)).toEqual([]);
  });

  it('suggests nothing for a name that resembles nothing', () => {
    expect(closestNames('dish name that doesn’t exist at all', names)).toEqual([]);
    expect(closestNames('zzzz', names)).toEqual([]);
  });

  it('still finds a badly misspelled name', () => {
    expect(closestNames('chikn biriyni', names)[0]).toBe('Chicken Biryani');
    expect(closestNames('buttr nan', names)[0]).toBe('Butter Naan');
  });

  it('suggests the closest names for a typo', () => {
    expect(closestNames('chiken biryni', names, 2)).toEqual(['Chicken Biryani', 'Veg Dum Biryani']);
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
    features: [],
    subscription: null,
  });

  it('gives an actor without report:read no sales or dish data', () => {
    const names = allowedToolDefs(
      actor([Permission.RESERVATION_READ, Permission.STOCK_READ, Permission.ASSISTANT_USE]),
    ).map((def) => def.name);
    expect(names).toEqual(['reservations', 'stock']);
  });

  it('gives the owner every data set', () => {
    expect(allowedToolDefs(actor([], true))).toHaveLength(ASSISTANT_TOOLS.length);
    expect(ASSISTANT_TOOLS.map((def) => def.name)).toEqual([
      'sales',
      'dishes',
      'reservations',
      'voidsAndLoss',
      'waste',
      'stock',
    ]);
  });
});

describeWithPostgres('Chotu data sets in PostgreSQL', () => {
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

  /** Runs a data set the way the model does: input parsed by its schema (defaults applied). */
  const run = async (
    tool: AssistantToolDef,
    seed: SeededRestaurant,
    input: Record<string, unknown>,
  ): Promise<ToolResult> => {
    const result = await tool.execute(ctx(seed), tool.inputSchema.parse(input));
    expect(assistantToolOutputSchema.safeParse(result).success).toBe(true);
    return result;
  };

  beforeEach(async () => {
    a = await seedRestaurant(prisma, { name: 'A' });
    b = await seedRestaurant(prisma, { name: 'B' });
  });

  afterEach(async () => {
    await a?.cleanup();
    await b?.cleanup();
  });

  afterAll(() => prisma.$disconnect());

  describe('comparing with an earlier period', () => {
    const compareInput = {
      ...DECEMBER,
      groupBy: 'dish',
      measures: ['netSales'],
      compareTo: 'lastMonth',
      rankBy: 'change',
      sort: 'bottom',
    };

    beforeEach(async () => {
      await a.paidOrder({
        paidAt: ist('2026-11-05T13:00:00'),
        lines: [
          { dish: 'Dal Makhani', quantity: 4, price: 250 },
          { dish: 'Butter Naan', quantity: 10, price: 50 },
          { dish: 'Paneer Tikka', quantity: 1, price: 300 },
        ],
      });
      // Outside the 1–11 Nov window that "last month" means for 1–11 Dec.
      await a.paidOrder({
        paidAt: ist('2026-11-20T13:00:00'),
        lines: [{ dish: 'Dal Makhani', quantity: 9, price: 250 }],
      });
      await a.paidOrder({
        paidAt: ist('2026-12-05T13:00:00'),
        lines: [
          { dish: 'Dal Makhani', quantity: 1, price: 250 },
          { dish: 'Butter Naan', quantity: 12, price: 50 },
        ],
      });
    });

    it('compares each group with the same calendar days last month, biggest drop first', async () => {
      const result = await run(dishes, a, compareInput);
      expect(result.summary).toMatchObject({
        rankedBy: 'change',
        sortedBy: 'netSales',
        previous: { range: { from: '2026-11-01', to: '2026-11-11' } },
      });
      expect(result.summary.groups).toEqual([
        { label: 'Dal Makhani', netSales: 250, previous: 1000, change: -750, changePct: -75 },
        // Sold last month and not at all this month: a full drop, still listed.
        { label: 'Paneer Tikka', netSales: 0, previous: 300, change: -300, changePct: -100 },
        { label: 'Butter Naan', netSales: 600, previous: 500, change: 100, changePct: 20 },
      ]);
    });

    it('ranks the biggest gain first with sort top', async () => {
      const result = await run(dishes, a, { ...compareInput, sort: 'top' });
      const labels = (result.summary.groups as { label: string }[]).map((g) => g.label);
      expect(labels).toEqual(['Butter Naan', 'Paneer Tikka', 'Dal Makhani']);
    });

    it('answers with one comparison table whose footer holds the totals and their change', async () => {
      const { cards } = await run(dishes, a, compareInput);
      expect(cards).toHaveLength(1);
      const table = cards[0]!;
      expect(table.kind).toBe('table');
      if (table.kind !== 'table') return;
      expect(table.title).toContain('1–11 Dec 2026 vs 1–11 Nov 2026');
      expect(table.columns.map((c) => [c.key, c.type])).toEqual([
        ['group', 'text'],
        ['now', 'money'],
        ['before', 'money'],
        ['change', 'change'],
        ['changePct', 'percent'],
      ]);
      expect(table.columns.find((c) => c.key === 'change')).toMatchObject({
        unit: 'money',
        goodWhen: 'up',
      });
      expect(table.footer).toEqual({
        group: 'All',
        now: 850,
        before: 1800,
        change: -950,
        changePct: -52.8,
      });
    });

    it('compareTo previous is the same number of days right before, not last month', async () => {
      const result = await run(dishes, a, { ...compareInput, compareTo: 'previous' });
      expect(result.summary).toMatchObject({
        previous: { range: { from: '2026-11-20', to: '2026-11-30' } },
      });
      const dal = (result.summary.groups as { label: string; previous: number }[]).find(
        (g) => g.label === 'Dal Makhani',
      );
      expect(dal?.previous).toBe(2250);
    });

    it('refuses rankBy change without a comparison or with a time grouping', async () => {
      const noCompare = await run(dishes, a, { ...DECEMBER, groupBy: 'dish', rankBy: 'change' });
      expect(noCompare.summary).toMatchObject({ error: 'RANK_BY_CHANGE_NEEDS_COMPARISON' });
      const byDay = await run(dishes, a, { ...compareInput, groupBy: 'day' });
      expect(byDay.summary).toMatchObject({ error: 'RANK_BY_CHANGE_NEEDS_COMPARISON' });
    });

    it('never mixes in another restaurant’s numbers', async () => {
      await b.paidOrder({
        paidAt: ist('2026-11-05T13:00:00'),
        lines: [{ dish: 'Dal Makhani', quantity: 100, price: 250 }],
      });
      const result = await run(dishes, a, compareInput);
      const dal = (result.summary.groups as { label: string; previous: number }[]).find(
        (g) => g.label === 'Dal Makhani',
      );
      expect(dal?.previous).toBe(1000);
    });
  });

  it('only ever returns the caller restaurant’s data', async () => {
    const line = [{ dish: 'Dal Makhani', quantity: 2, price: 250 }];
    await a.paidOrder({ paidAt: ist('2026-12-05T13:00:00'), lines: line });
    await b.paidOrder({ paidAt: ist('2026-12-05T13:00:00'), lines: line });
    const other = await b.paidOrder({ paidAt: ist('2026-12-06T13:00:00'), lines: line });
    await b.voidItem({
      orderId: other.orderId,
      orderItemId: other.orderItemIds[0]!,
      voidedAt: ist('2026-12-06T13:10:00'),
    });
    await a.reservation({
      createdAt: ist('2026-12-02T10:00:00'),
      reservationAt: ist('2026-12-03T20:00:00'),
    });
    await b.reservation({
      createdAt: ist('2026-12-02T10:00:00'),
      reservationAt: ist('2026-12-03T20:00:00'),
    });
    await b.waste({ item: 'Milk', cost: 90, localDay: '2026-12-04' });

    expect((await run(sales, a, { ...DECEMBER, groupBy: 'day' })).summary).toMatchObject({
      totals: { netSales: 500, bills: 1 },
    });
    expect(
      (await run(reservations, a, { ...DECEMBER, dateField: 'created' })).summary,
    ).toMatchObject({ totals: { bookings: 1 } });
    expect((await run(waste, a, DECEMBER)).summary).toMatchObject({
      totals: { cost: 0, entries: 0 },
    });
    expect((await run(voidsAndLoss, a, DECEMBER)).summary).toMatchObject({
      totals: { voids: 0, lossValue: 0 },
    });
  });

  it('counts a bill paid at 23:50 IST on that day, not the next', async () => {
    await a.paidOrder({
      paidAt: ist('2026-12-10T23:50:00'),
      lines: [{ dish: 'Dal Makhani', quantity: 1, price: 300 }],
    });
    const tenth = await run(sales, a, { from: '2026-12-10', to: '2026-12-10' });
    const eleventh = await run(sales, a, { from: '2026-12-11', to: '2026-12-11' });
    expect(tenth.summary).toMatchObject({ totals: { netSales: 300 } });
    expect(eleventh.summary).toMatchObject({ totals: { netSales: 0 } });
  });

  it('fills every day of a series and groups by hour in IST', async () => {
    await a.paidOrder({
      paidAt: ist('2026-12-03T21:15:00'),
      lines: [{ dish: 'Dal Makhani', quantity: 1, price: 300 }],
    });
    const byDay = await run(sales, a, { ...DECEMBER, groupBy: 'day', measures: ['netSales'] });
    expect(byDay.cards[1]?.kind).toBe('line');
    expect(byDay.summary.groupCount).toBe(11);
    const byHour = await run(sales, a, { ...DECEMBER, groupBy: 'hour', measures: ['netSales'] });
    expect(byHour.summary.groups).toEqual([{ label: '21:00', netSales: 300 }]);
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
    const christmas = { from: '2025-12-25', to: '2025-12-25', mode: 'list' };
    const created = await run(reservations, a, { ...christmas, dateField: 'created' });
    const visiting = await run(reservations, a, { ...christmas, dateField: 'visit' });
    expect(created.summary).toMatchObject({ bookings: 1 });
    expect(visiting.summary).toMatchObject({ bookings: 1 });
    const createdRows = created.cards[1];
    expect(createdRows?.kind === 'table' && createdRows.rows[0]?.when).toBe('2026-01-02T20:00');
  });

  it('masks phones in cards and keeps them out of the summary, also for guest groups', async () => {
    await a.reservation({
      guestName: 'Rohan Mehta',
      phone: '+919876543321',
      createdAt: ist('2026-12-02T10:00:00'),
      reservationAt: ist('2026-12-03T20:00:00'),
      status: 'COMPLETED',
    });
    for (const input of [
      { ...DECEMBER, mode: 'list' },
      { ...DECEMBER, groupBy: 'guest' },
      { ...DECEMBER, mode: 'list', filters: { guest: '3321' } },
    ]) {
      const result = await run(reservations, a, input);
      const table = result.cards.find((card) => card.kind === 'table');
      expect(table?.kind === 'table' && table.rows[0]).toMatchObject({
        guest: 'Rohan',
        phone: '98xxxxx321',
      });
      const summary = JSON.stringify(result.summary);
      expect(summary).not.toMatch(/987654|43321|98xxxxx321/);
      expect(summary).not.toContain('Mehta');
    }
  });

  it('leaves voided quantities out of dish sales and lists unsold dishes at the bottom', async () => {
    await a.paidOrder({
      paidAt: ist('2026-12-05T13:00:00'),
      lines: [
        { dish: 'Dal Makhani', quantity: 3, voided: 1, price: 200 },
        { dish: 'Butter Naan', quantity: 1, voided: 1, price: 50 },
      ],
    });
    const top = await run(dishes, a, {
      ...DECEMBER,
      groupBy: 'dish',
      measures: ['quantity', 'netSales', 'share'],
    });
    expect(top.summary.groups).toEqual([
      { label: 'Dal Makhani', quantity: 2, netSales: 400, share: 100 },
    ]);
    const bottom = await run(dishes, a, {
      ...DECEMBER,
      groupBy: 'dish',
      sort: 'bottom',
      measures: ['quantity'],
    });
    expect(bottom.summary.groups).toEqual([
      { label: 'Butter Naan', quantity: 0 },
      { label: 'Paneer Tikka', quantity: 0 },
      { label: 'Dal Makhani', quantity: 2 },
    ]);
  });

  it('treats "all" as no filter and suggests names when a filter misses', async () => {
    await a.paidOrder({
      paidAt: ist('2026-12-05T13:00:00'),
      lines: [{ dish: 'Dal Makhani', quantity: 1, price: 200 }],
    });
    const all = await run(dishes, a, { ...DECEMBER, filters: { category: 'all' } });
    expect(all.summary).toMatchObject({ totals: { quantity: 1 } });
    expect(all.summary).not.toHaveProperty('filters');

    const miss = await run(dishes, a, { ...DECEMBER, filters: { dish: 'paner tika' } });
    expect(miss.cards).toEqual([]);
    expect(miss.summary).toMatchObject({ error: 'FILTER_NO_MATCH', filter: 'dish' });
    expect((miss.summary.suggestions as string[])[0]).toBe('Paneer Tikka');
  });

  it('says which groupings a measure supports', async () => {
    const result = await run(sales, a, {
      ...DECEMBER,
      measures: ['netSales'],
      groupBy: 'paymentMethod',
    });
    expect(result.summary).toMatchObject({ error: 'GROUP_BY_NOT_SUPPORTED' });
    expect(result.summary.options).toContain('table');
  });

  it('computes the re-order metrics', async () => {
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

    const again = await run(dishes, a, { ...DECEMBER, reorder: 'againSameVisit' });
    expect(again.summary.dishes).toEqual([{ label: 'Butter Naan', pct: 100, visits: 1 }]);
    const repeat = await run(dishes, a, { ...DECEMBER, reorder: 'repeatGuests' });
    expect(repeat.summary.dishes).toEqual([{ label: 'Dal Makhani', guests: 1 }]);
  });

  it('excludes disputed waste and compares with the previous period', async () => {
    await a.waste({ item: 'Milk', cost: 200, localDay: '2026-12-10' });
    await a.waste({ item: 'Milk', cost: 999, localDay: '2026-12-10', status: 'DISPUTED' });
    await a.waste({ item: 'Rice', cost: 100, localDay: '2026-12-11' });
    await a.waste({ item: 'Rice', cost: 150, localDay: '2026-12-08' }); // the previous 2-day window
    await a.waste({ item: 'Rice', cost: 50, localDay: '2026-12-09' });
    const result = await run(waste, a, {
      from: '2026-12-10',
      to: '2026-12-11',
      compareWithPrevious: true,
    });
    expect(result.summary).toMatchObject({
      totals: { cost: 300, entries: 2 },
      previous: { totals: { cost: 200 }, changePct: { cost: 50 } },
    });
    const byItem = await run(waste, a, {
      from: '2026-12-10',
      to: '2026-12-11',
      groupBy: 'item',
      measures: ['cost', 'quantity'],
    });
    expect(byItem.summary.groups).toEqual([
      { label: 'Milk (kg)', cost: 200, quantity: 1 },
      { label: 'Rice (kg)', cost: 100, quantity: 1 },
    ]);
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
    const result = await run(sales, a, { ...DECEMBER, groupBy: 'table', measures: ['netSales'] });
    expect(result.summary.insight).toBe('T2 brought 75% of revenue from 25% of covers');
    expect(result.summary.groups).toEqual([
      { label: 'T2', netSales: 300 },
      { label: 'T1', netSales: 100 },
    ]);
  });

  describe('voids', () => {
    type VoidOptions = Partial<Parameters<SeededRestaurant['voidItem']>[0]>;

    /** Voids of one order: each line voided with a different outcome. */
    const seedVoids = async (): Promise<void> => {
      const order = await a.paidOrder({
        paidAt: ist('2026-12-05T13:00:00'),
        lines: [
          { dish: 'Paneer Tikka', quantity: 4, price: 300 },
          { dish: 'Dal Makhani', quantity: 4, price: 200 },
          { dish: 'Butter Naan', quantity: 4, price: 50 },
        ],
      });
      const [paneer, dal, naan] = order.orderItemIds as [string, string, string];
      const v = (orderItemId: string, extra: VoidOptions) =>
        a.voidItem({
          orderId: order.orderId,
          orderItemId,
          voidedAt: ist('2026-12-05T13:30:00'),
          ...extra,
        });
      await v(paneer, { quantity: 2, resolution: 'PENDING_RESOLUTION' }); // unexplained: 600
      await v(paneer, { resolution: 'LOGGED_AS_WASTE' }); // wasted: 300
      await v(dal, { kotStatus: 'PENDING', resolution: 'NOT_REQUIRED' }); // not cooked
      await v(dal, { kotStatus: null, resolution: 'NOT_REQUIRED' }); // never sent
      await v(dal, { resolution: 'GIVEN_TO_GUEST' }); // guest paid
      await v(naan, { resolution: 'RETURNED_TO_STOCK' }); // back in stock
      await v(naan, { chargedToGuest: true, resolution: 'PENDING_RESOLUTION' }); // guest paid
    };

    it('values only real loss, by Loss Detective’s buckets', async () => {
      await seedVoids();
      const result = await run(voidsAndLoss, a, {
        ...DECEMBER,
        measures: ['voids', 'lossValue', 'voidValue', 'cookedVoids'],
        groupBy: 'lossBucket',
      });
      expect(result.summary.totals).toEqual({
        voids: 7,
        lossValue: 900,
        voidValue: 1600,
        cookedVoids: 5,
      });
      expect(result.summary.groups).toEqual([
        { label: 'Not cooked', voids: 2, lossValue: 0, voidValue: 400, cookedVoids: 0 },
        { label: 'Guest paid', voids: 2, lossValue: 0, voidValue: 250, cookedVoids: 2 },
        { label: 'Back in stock', voids: 1, lossValue: 0, voidValue: 50, cookedVoids: 1 },
        { label: 'Wasted', voids: 1, lossValue: 300, voidValue: 300, cookedVoids: 1 },
        { label: 'Unexplained', voids: 1, lossValue: 600, voidValue: 600, cookedVoids: 1 },
      ]);
    });

    it('answers "which dish is voided most" and filters cooked voids', async () => {
      await seedVoids();
      const byDish = await run(voidsAndLoss, a, {
        ...DECEMBER,
        groupBy: 'dish',
        measures: ['voids', 'lossValue'],
      });
      expect(byDish.summary.groups).toEqual([
        { label: 'Dal Makhani', voids: 3, lossValue: 0 },
        { label: 'Butter Naan', voids: 2, lossValue: 0 },
        { label: 'Paneer Tikka', voids: 2, lossValue: 900 },
      ]);
      const cooked = await run(voidsAndLoss, a, {
        ...DECEMBER,
        groupBy: 'dish',
        measures: ['voids'],
        filters: { cookedOnly: true, dish: 'all' },
      });
      expect(cooked.summary.groups).toEqual([
        { label: 'Butter Naan', voids: 2 },
        { label: 'Paneer Tikka', voids: 2 },
        { label: 'Dal Makhani', voids: 1 },
      ]);
    });

    it('names a combo void by its component dish', async () => {
      const order = await a.paidOrder({
        paidAt: ist('2026-12-05T13:00:00'),
        lines: [{ dish: 'Dal Makhani', quantity: 1, price: 400 }],
      });
      await a.voidItem({
        orderId: order.orderId,
        orderItemId: order.orderItemIds[0]!,
        voidedAt: ist('2026-12-05T13:20:00'),
        componentDish: 'Butter Naan',
      });
      const result = await run(voidsAndLoss, a, {
        ...DECEMBER,
        groupBy: 'dish',
        measures: ['voids'],
      });
      expect(result.summary.groups).toEqual([{ label: 'Butter Naan', voids: 1 }]);
    });

    it('lists single voids with their outcome', async () => {
      await seedVoids();
      const result = await run(voidsAndLoss, a, {
        ...DECEMBER,
        mode: 'list',
        filters: { lossBucket: ['WASTED', 'UNEXPLAINED'] },
      });
      expect(result.summary).toMatchObject({ voids: 2, lossValue: 900 });
    });
  });

  it('refuses ranges over 366 days', async () => {
    const result = await run(sales, a, { from: '2025-01-01', to: '2026-12-11', groupBy: 'month' });
    expect(result).toEqual({ cards: [], followUps: [], summary: { error: 'RANGE_TOO_LONG' } });
  });
});
