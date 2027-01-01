import { SYSTEM_TABLE_STATUSES } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import { PrismaService } from '../common/database/prisma.service';
import { GuestStatisticsRepository } from './guest-statistics.repository';
import { GuestStatisticsService } from './guest-statistics.service';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

describeWithPostgres('Guest statistics in PostgreSQL', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const service = new GuestStatisticsService(new GuestStatisticsRepository(prisma));

  let actor: Actor;
  let tableId: string;
  let sequence = 0;
  const restaurantIds: string[] = [];

  const query = (view: string, extra: Record<string, unknown> = {}) =>
    ({ page: 1, pageSize: 20, view, ...extra }) as Parameters<typeof service.list>[1];
  const all = { page: 1, pageSize: 20, view: 'TOP_SPENDERS' } as Parameters<typeof service.list>[1];

  async function seedRestaurant(): Promise<{ actor: Actor; tableId: string }> {
    const { id: restaurantId } = await prisma.restaurant.create({
      data: { name: 'REST-159', timezone: 'UTC' },
    });
    restaurantIds.push(restaurantId);
    const role = await prisma.role.create({ data: { restaurantId, name: 'Owner', isOwner: true } });
    const user = await prisma.user.create({
      data: { restaurantId, roleId: role.id, name: 'Owner', email: `${restaurantId}@example.test` },
    });
    const section = await prisma.diningSection.create({ data: { restaurantId, name: 'Floor' } });
    const statuses = await prisma.tableStatus.createManyAndReturn({
      data: SYSTEM_TABLE_STATUSES.map((status) => ({ ...status, restaurantId, isSystem: true })),
    });
    const available = statuses.find(({ code }) => code === 'AVAILABLE');
    const table = await prisma.restaurantTable.create({
      data: {
        restaurantId,
        sectionId: section.id,
        tableNumber: 'T4',
        capacity: 4,
        currentStatusId: available?.id ?? '',
      },
    });
    return {
      actor: {
        restaurantId,
        userId: user.id,
        roleId: role.id,
        role: 'Owner',
        isOwner: true,
        permissions: [],
        emailVerifiedAt: null,
        features: [],
        subscription: null,
      },
      tableId: table.id,
    };
  }

  const makeGuest = (name: string, restaurantId = actor.restaurantId) =>
    prisma.guest.create({
      data: {
        restaurantId,
        guestName: name,
        phoneNumber: `+9155${String(++sequence).padStart(8, '0')}`,
      },
    });

  type BillSpec = {
    amount: number;
    paidAt: Date;
    /** Reservation (or walk-in) guest. */
    guestId?: string;
    reservationId?: string;
    /** QR guests in join order. */
    qrGuestIds?: string[];
    billStatus?: 'PAID' | 'OPEN' | 'CANCELLED';
  };

  async function bill(spec: BillSpec, tenant = { actor, tableId }) {
    const { restaurantId, userId } = tenant.actor;
    let reservationId = spec.reservationId;
    if (!reservationId && spec.guestId) {
      reservationId = (
        await prisma.reservation.create({
          data: {
            restaurantId,
            guestId: spec.guestId,
            createdByUserId: userId,
            reservationAt: spec.paidAt,
            partySize: 2,
            status: 'COMPLETED',
          },
        })
      ).id;
    }
    const order = await prisma.order.create({
      data: {
        restaurantId,
        tableId: tenant.tableId,
        createdByUserId: userId,
        status: 'COMPLETED',
        openedAt: spec.paidAt,
        businessDate: new Date(spec.paidAt.toISOString().slice(0, 10)),
        reservationId,
      },
    });
    const status = spec.billStatus ?? 'PAID';
    await prisma.bill.create({
      data: {
        restaurantId,
        orderId: order.id,
        generatedByUserId: userId,
        billNumber: `B-${++sequence}`,
        totalAmount: spec.amount,
        status,
        generatedAt: spec.paidAt,
        paidAt: status === 'PAID' ? spec.paidAt : null,
        businessDate: new Date(spec.paidAt.toISOString().slice(0, 10)),
      },
    });
    if (spec.qrGuestIds?.length) {
      const session = await prisma.qrSession.create({
        data: { restaurantId, tableId: tenant.tableId, orderId: order.id },
      });
      for (const [index, guestId] of spec.qrGuestIds.entries()) {
        await prisma.qrGuest.create({
          data: {
            restaurantId,
            sessionId: session.id,
            guestId,
            displayName: `Guest ${index}`,
            secretHash:
              crypto.randomUUID().replaceAll('-', '') +
              crypto.randomUUID().replaceAll('-', '').slice(0, 32),
            createdAt: new Date(spec.paidAt.getTime() + index * 1000),
          },
        });
      }
    }
    return order.id;
  }

  const reservation = (guestId: string, status: 'NO_SHOW' | 'CANCELLED', at: Date) =>
    prisma.reservation.create({
      data: {
        restaurantId: actor.restaurantId,
        guestId,
        createdByUserId: actor.userId,
        reservationAt: at,
        partySize: 2,
        status,
      },
    });

  beforeEach(async () => {
    ({ actor, tableId } = await seedRestaurant());
  });

  afterEach(async () => {
    for (const restaurantId of restaurantIds.splice(0)) {
      await prisma.$transaction([
        prisma.qrFeedback.deleteMany({ where: { restaurantId } }),
        prisma.qrGuest.deleteMany({ where: { restaurantId } }),
        prisma.qrSession.deleteMany({ where: { restaurantId } }),
        prisma.bill.deleteMany({ where: { restaurantId } }),
        prisma.orderItem.deleteMany({ where: { order: { restaurantId } } }),
        prisma.order.deleteMany({ where: { restaurantId } }),
        prisma.reservation.deleteMany({ where: { restaurantId } }),
        prisma.guest.deleteMany({ where: { restaurantId } }),
        prisma.menuItem.deleteMany({ where: { restaurantId } }),
        prisma.menuCategory.deleteMany({ where: { restaurantId } }),
        prisma.restaurantTable.deleteMany({ where: { restaurantId } }),
        prisma.tableStatus.deleteMany({ where: { restaurantId } }),
        prisma.diningSection.deleteMany({ where: { restaurantId } }),
        prisma.user.deleteMany({ where: { restaurantId } }),
        prisma.role.deleteMany({ where: { restaurantId } }),
        prisma.restaurant.delete({ where: { id: restaurantId } }),
      ]);
    }
  });

  afterAll(() => prisma.$disconnect());

  it('credits the whole bill to the reservation guest and a visit to each QR guest', async () => {
    const [owner, b, c, d] = await Promise.all(
      ['Owner', 'B', 'C', 'D'].map((name) => makeGuest(name)),
    );
    await bill({
      amount: 4000,
      paidAt: daysAgo(1),
      guestId: owner?.id,
      qrGuestIds: [b, c, d].map((g) => g?.id ?? ''),
    });

    const top = await service.list(actor, all);
    expect(top.data.map(({ guestName }) => guestName)).toEqual(['Owner']);
    expect(top.data[0]).toMatchObject({ spend: '4000.00', visits: 1, averageBill: '4000.00' });

    const frequent = await service.list(actor, query('MOST_FREQUENT'));
    expect(frequent.data).toHaveLength(4);
    expect(frequent.data.every(({ visits }) => visits === 1)).toBe(true);
    expect(frequent.data.find(({ guestName }) => guestName === 'B')).toMatchObject({
      spend: '0.00',
      averageBill: null,
    });
  });

  it('ranks spend numerically, not alphabetically', async () => {
    const [big, mid, small] = await Promise.all(['Big', 'Mid', 'Small'].map((n) => makeGuest(n)));
    await bill({ amount: 215933.55, paidAt: daysAgo(1), guestId: big?.id });
    await bill({ amount: 9912, paidAt: daysAgo(1), guestId: mid?.id });
    await bill({ amount: 992.25, paidAt: daysAgo(1), guestId: small?.id });

    const top = await service.list(actor, all);

    expect(top.data.map(({ guestName }) => guestName)).toEqual(['Big', 'Mid', 'Small']);
  });

  it('credits a QR-only order to the first guest to join', async () => {
    const [first, second] = await Promise.all([makeGuest('First'), makeGuest('Second')]);
    await bill({
      amount: 900,
      paidAt: daysAgo(2),
      qrGuestIds: [first?.id ?? '', second?.id ?? ''],
    });

    const top = await service.list(actor, all);
    expect(top.data.map(({ guestName, spend }) => [guestName, spend])).toEqual([
      ['First', '900.00'],
    ]);
    const summary = await service.summary(actor, {});
    expect(summary).toMatchObject({ guestSpend: '900.00', unlinkedSales: '0.00', activeGuests: 2 });
  });

  it('counts two paid bills on one reservation as one visit', async () => {
    const guest = await makeGuest('Split');
    const first = await prisma.reservation.create({
      data: {
        restaurantId: actor.restaurantId,
        guestId: guest.id,
        createdByUserId: actor.userId,
        reservationAt: daysAgo(3),
        partySize: 4,
        status: 'COMPLETED',
      },
    });
    await bill({ amount: 600, paidAt: daysAgo(3), reservationId: first.id });
    await bill({ amount: 400, paidAt: daysAgo(3), reservationId: first.id });

    const top = await service.list(actor, all);
    expect(top.data[0]).toMatchObject({ spend: '1000.00', visits: 1, averageBill: '1000.00' });
  });

  it('ignores unpaid and cancelled bills', async () => {
    const guest = await makeGuest('Unpaid');
    await bill({ amount: 500, paidAt: daysAgo(1), guestId: guest.id, billStatus: 'OPEN' });
    await bill({ amount: 500, paidAt: daysAgo(1), guestId: guest.id, billStatus: 'CANCELLED' });

    expect((await service.list(actor, all)).data).toHaveLength(0);
    expect(await service.summary(actor, {})).toMatchObject({
      activeGuests: 0,
      unlinkedSales: '0.00',
    });
  });

  it('puts an order with no guest into unlinked sales', async () => {
    await bill({ amount: 750, paidAt: daysAgo(1) });

    expect(await service.summary(actor, {})).toMatchObject({
      activeGuests: 0,
      guestSpend: '0.00',
      unlinkedSales: '750.00',
      repeatRatePercent: null,
    });
  });

  it('splits new and returning guests at the range boundary', async () => {
    const [newcomer, regular] = await Promise.all([makeGuest('New'), makeGuest('Regular')]);
    await bill({ amount: 100, paidAt: daysAgo(40), guestId: regular.id });
    await bill({ amount: 100, paidAt: daysAgo(5), guestId: regular.id });
    await bill({ amount: 100, paidAt: daysAgo(5), guestId: newcomer.id });
    const today = new Date().toISOString().slice(0, 10);
    const from = daysAgo(10).toISOString().slice(0, 10);

    const summary = await service.summary(actor, { from, to: today });

    expect(summary).toMatchObject({
      activeGuests: 2,
      newGuests: 1,
      returningGuests: 1,
      repeatRatePercent: 50,
    });
  });

  it('flags lapsed regulars at 60 days and 3 visits, not before', async () => {
    const [atBoundary, tooRecent, tooFew] = await Promise.all([
      makeGuest('Sixty'),
      makeGuest('FiftyNine'),
      makeGuest('TwoVisits'),
    ]);
    for (const days of [120, 90, 60])
      await bill({ amount: 100, paidAt: daysAgo(days), guestId: atBoundary.id });
    for (const days of [120, 90, 59])
      await bill({ amount: 100, paidAt: daysAgo(days), guestId: tooRecent.id });
    for (const days of [120, 60])
      await bill({ amount: 100, paidAt: daysAgo(days), guestId: tooFew.id });

    const lapsed = await service.list(actor, query('LAPSED', { preset: 'last7' }));

    expect(lapsed.data.map(({ guestName }) => guestName)).toEqual(['Sixty']);
    expect(lapsed.data[0]).toMatchObject({ spend: '300.00', visits: 3 });
  });

  it('ranks no-shows, then cancellations, within the range', async () => {
    const [twice, onceAndCancelled, cancelledOnly, outside] = await Promise.all(
      ['Twice', 'Once', 'Cancelled', 'Outside'].map((name) => makeGuest(name)),
    );
    await reservation(twice?.id ?? '', 'NO_SHOW', daysAgo(3));
    await reservation(twice?.id ?? '', 'NO_SHOW', daysAgo(4));
    await reservation(onceAndCancelled?.id ?? '', 'NO_SHOW', daysAgo(5));
    await reservation(onceAndCancelled?.id ?? '', 'CANCELLED', daysAgo(5));
    await reservation(cancelledOnly?.id ?? '', 'CANCELLED', daysAgo(2));
    await reservation(outside?.id ?? '', 'NO_SHOW', daysAgo(90));
    const from = daysAgo(30).toISOString().slice(0, 10);
    const to = new Date().toISOString().slice(0, 10);

    const result = await service.list(actor, query('NO_SHOWS', { from, to }));

    expect(
      result.data.map(({ guestName, noShows, cancellations }) => [
        guestName,
        noShows,
        cancellations,
      ]),
    ).toEqual([
      ['Twice', 2, 0],
      ['Once', 1, 1],
      ['Cancelled', 0, 1],
    ]);
  });

  it('searches by name or phone number, escaping wildcards, and keeps the total past the last page', async () => {
    const guest = await makeGuest('Aarav Sharma');
    await makeGuest('100%');
    await bill({ amount: 100, paidAt: daysAgo(1), guestId: guest.id });

    const byName = await service.list(actor, query('MOST_FREQUENT', { search: 'aarav' }));
    const byPhone = await service.list(
      actor,
      query('MOST_FREQUENT', { search: guest.phoneNumber.slice(-5) }),
    );
    const wildcard = await service.list(actor, query('MOST_FREQUENT', { search: '%' }));
    const pastEnd = await service.list(actor, query('MOST_FREQUENT', { page: 5 }));

    expect(byName.data).toHaveLength(1);
    expect(byPhone.data).toHaveLength(1);
    expect(wildcard.data).toHaveLength(0);
    expect(pastEnd.data).toHaveLength(0);
    expect(pastEnd.meta.total).toBe(1);
  });

  it('never returns another restaurant’s guests and 404s on their id', async () => {
    const other = await seedRestaurant();
    const stranger = await makeGuest('Stranger', other.actor.restaurantId);
    await bill({ amount: 999, paidAt: daysAgo(1), guestId: stranger.id }, other);

    expect((await service.list(actor, all)).data).toHaveLength(0);
    expect(await service.summary(actor, {})).toMatchObject({
      activeGuests: 0,
      unlinkedSales: '0.00',
    });
    await expect(service.detail(actor, stranger.id)).rejects.toThrow('Guest not found');
    await expect(service.detail(other.actor, stranger.id)).resolves.toMatchObject({
      spend: '999.00',
    });
  });

  it('builds the guest detail with dishes, feedback and recent visits', async () => {
    const [owner, friend] = await Promise.all([makeGuest('Owner'), makeGuest('Friend')]);
    const orderId = await bill({
      amount: 1000,
      paidAt: daysAgo(2),
      guestId: owner.id,
      qrGuestIds: [friend.id],
    });
    const category = await prisma.menuCategory.create({
      data: { restaurantId: actor.restaurantId, name: 'Mains', categoryType: 'FOOD' },
    });
    const dish = await prisma.menuItem.create({
      data: {
        restaurantId: actor.restaurantId,
        categoryId: category.id,
        name: 'Butter Chicken',
        price: 100,
        itemType: 'FOOD',
        recipeRequired: false,
      },
    });
    await prisma.orderItem.create({
      data: { orderId, menuItemId: dish.id, quantity: 3, voidedQuantity: 1, unitPrice: 100 },
    });
    await prisma.qrFeedback.create({
      data: {
        restaurantId: actor.restaurantId,
        tableId,
        submissionId: crypto.randomUUID(),
        guestId: owner.id,
        rating: 4,
      },
    });
    await reservation(owner.id, 'NO_SHOW', daysAgo(10));

    const detail = await service.detail(actor, owner.id);
    const companion = await service.detail(actor, friend.id);

    expect(detail).toMatchObject({
      spend: '1000.00',
      visits: 1,
      noShows: 1,
      feedback: { average: 4, count: 1 },
      favouriteDishes: [{ menuItemId: dish.id, name: 'Butter Chicken', quantity: 2 }],
    });
    expect(detail.recentVisits).toEqual([
      expect.objectContaining({ amount: '1000.00', tableNumber: 'T4', isMainGuest: true }),
    ]);
    expect(companion.recentVisits[0]).toMatchObject({ amount: '1000.00', isMainGuest: false });
    expect(companion).toMatchObject({ spend: '0.00', visits: 1, averageBill: null });
  });
});
