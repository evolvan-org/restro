/**
 * Loss Detective scenario for John's Bistro.
 *
 *   yarn workspace @rms/api scenario:loss [--dry-run] [--reset-only] [--force] [--smoke]
 *
 * Plays twelve weeks of restaurant life through the running API (walk-ins, orders, KOTs, voids and
 * their resolutions, bills, discounts, payments, purchase orders, goods receipts, waste), moving
 * each step back to its simulated day, submits the opening count six weeks ago, and leaves the
 * closing count as a DRAFT for you to submit in the app. Running it again first clears the
 * previous run (its orders, waste, deliveries, counts, Loss Detective analyses and flags, and the
 * stock they moved), so every run starts from the same place. See README.md.
 */
import { PrismaClient } from '@rms/db';

import { ApiSession } from './api-client';
import { applyTimeline } from './backdate';
import { closingCount, firstCount } from './counts';
import { Ledger } from './ledger';
import { buildPlan, DISHES, FIRST_COUNT_MINUTE, type PlannedDay, WINDOW_DAYS } from './plan';
import { describeError, type Lookup, ScenarioRunner, type Sessions } from './run';
import { loadRootEnv, localDate, localTime, log, WEEKDAY } from './support';

const OWNER_EMAIL = 'john.doe@gmail.com';
const TABLES = {
  karan: ['T11', 'T12', 'T13', 'T14'],
  rohan: ['T21', 'T22', 'T23', 'T24'],
} as const;

async function main(): Promise<void> {
  loadRootEnv();
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const force = args.has('--force');
  const resetOnly = args.has('--reset-only');
  // Story days only, one ordinary order each: flushes API errors in seconds (numbers won't add up).
  const smoke = args.has('--smoke');
  const baseUrl =
    process.env.SCENARIO_API_URL ?? `http://localhost:${process.env.API_PORT ?? 3000}`;
  const password = process.env.SCENARIO_PASSWORD ?? 'qwerty123';
  const db = new PrismaClient();
  let ledger: Ledger | null = null;

  try {
    const owner = await db.user.findFirst({
      where: { email: { equals: OWNER_EMAIL, mode: 'insensitive' } },
      select: {
        restaurant: { select: { id: true, name: true, timezone: true, createdAt: true } },
      },
    });
    if (!owner)
      throw new Error(
        `John's Bistro not found (no ${OWNER_EMAIL}). Run the restaurant seed first.`,
      );
    const restaurant = owner.restaurant;
    const periods = await db.servicePeriod.findMany({
      where: { restaurantId: restaurant.id },
      select: { name: true, startMinute: true, endMinute: true },
      orderBy: { sortOrder: 'asc' },
    });
    const plan = buildPlan(restaurant.timezone);
    if (smoke) {
      plan.days = plan.days.filter(
        (day) =>
          day.offset === -WINDOW_DAYS - 3 ||
          day.offset === -10 ||
          day.deliveries.length ||
          day.waste.some((w) => w.tag) ||
          day.orders.some(
            (o) =>
              o.voids.some((v) => v.stage !== 'PENDING') ||
              o.discount?.pct === 18 ||
              o.cancelFirstBill,
          ),
      );
      for (const day of plan.days) {
        const ordinary = day.orders.find((o) => !o.voids.length && !o.discount);
        day.orders = day.orders.filter(
          (o) =>
            o === ordinary ||
            o.voids.some((v) => v.stage !== 'PENDING') ||
            o.discount?.pct === 18 ||
            o.cancelFirstBill,
        );
      }
    }
    const database = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1);

    const totals = plan.days.reduce(
      (sum, day) => ({
        orders: sum.orders + day.orders.length,
        voids: sum.voids + day.orders.reduce((n, o) => n + o.voids.length, 0),
        deliveries: sum.deliveries + day.deliveries.length,
      }),
      { orders: 0, voids: 0, deliveries: 0 },
    );
    log(`Loss Detective scenario · ${restaurant.name} · database "${database}" · API ${baseUrl}`);
    log(
      `  ${plan.days.length} days (${plan.days[0]!.date} → ${plan.days.at(-1)!.date}), opening count ${plan.firstCountDate}, ` +
        `${totals.orders} orders, ${totals.voids} voids, ${totals.deliveries} delivery runs`,
    );
    if (dryRun) {
      for (const day of plan.days.filter(
        (d) =>
          d.orders.some((o) => o.voids.some((v) => v.tag)) ||
          d.deliveries.some((x) => x.note) ||
          d.waste.some((w) => w.tag),
      )) {
        const tags = day.orders.flatMap((o) => o.voids.flatMap((v) => (v.tag ? [v.tag] : [])));
        const notes = [
          ...tags,
          ...day.deliveries.flatMap((x) => (x.note ? [x.note] : [])),
          ...day.waste.flatMap((w) => (w.tag ? [`waste: ${w.tag}`] : [])),
        ];
        log(`  ${day.date} ${WEEKDAY[day.weekday]} · ${notes.join(' · ')}`);
      }
      log('Dry run: nothing written.');
      return;
    }

    // ---- Clear the previous run --------------------------------------------------------------
    const previous = Ledger.previous(database, restaurant);
    if (previous) {
      log(`Clearing the previous run (started ${previous.startedAt.toISOString()})…`);
      await previous.reset(db);
    } else if (resetOnly) {
      log('No recorded scenario run on this database: nothing to clear.');
    }
    if (resetOnly) return;

    // ---- Guard -------------------------------------------------------------------------------
    const counts = await db.stockCount.findMany({
      where: { restaurantId: restaurant.id },
      select: { status: true },
    });
    if (counts.some((c) => c.status === 'DRAFT')) {
      throw new Error(
        'A stock count is already open (DRAFT). Cancel or submit it in the app first.',
      );
    }
    if (counts.length && !force) {
      throw new Error(
        `${restaurant.name} already has ${counts.length} stock count(s) that no recorded scenario run made ` +
          '(made in the app, or by a run from before reruns cleared themselves). Reset the database once ' +
          '(yarn workspace @rms/db migrate:reset), or re-run with --force to add twelve weeks on top.',
      );
    }

    // ---- Sessions and lookups ----------------------------------------------------------------
    const session = (email: string) => new ApiSession(baseUrl, email, password);
    const api: Sessions = {
      manager: session('manager@gmail.com'),
      karan: session('captain@gmail.com'),
      rohan: session('captain2@gmail.com'),
      kitchen: session('kitchen@gmail.com'),
      reception: session('reception@gmail.com'),
    };
    try {
      await api.manager.login();
    } catch (error) {
      throw new Error(
        `Cannot reach the API at ${baseUrl} (${describeError(error)}). Start it first.`,
      );
    }
    for (const user of Object.values(api)) await user.login();

    const lookup = await buildLookup(db, api, restaurant.id, {
      id: restaurant.id,
      timezone: restaurant.timezone,
      servicePeriods: periods,
    });
    const runner = new ScenarioRunner(db, api, lookup);
    ledger = await Ledger.start(db, database, restaurant);
    runner.timeline.ledger = ledger;
    const startedAt = Date.now();

    // ---- Baseline weeks, a no-cost ingredient, the opening count ------------------------------
    const firstCountAt = localTime(plan.firstCountDate, FIRST_COUNT_MINUTE, restaurant.timezone);
    for (const day of plan.days.filter((d) => !d.inWindow)) {
      if (day.offset === -WINDOW_DAYS - 3) await addSaffron(db, api.manager, runner, day, lookup);
      await playDay(runner, day);
    }
    runner.timeline.begin(firstCountAt);
    await firstCount(db, api.manager, restaurant.id, firstCountAt);
    runner.timeline.mark(new Date(firstCountAt.getTime() + 45 * 60_000));
    await applyTimeline(db, lookup.restaurant, runner.timeline);

    // ---- The six weeks Loss Detective will analyse --------------------------------------------
    for (const day of plan.days.filter((d) => d.inWindow)) {
      if (day.offset === -10) await addTruffleOil(api.manager, runner, day, lookup);
      await playDay(runner, day);
    }

    // ---- Seeded waste awaiting review is acknowledged, so the windows are not blocked ----------
    const acknowledged = await runner.acknowledgeSeededWaste();
    if (acknowledged) log(`Seeded waste awaiting review · ${acknowledged} acknowledged`);

    // ---- Today: the closing count, left open ---------------------------------------------------
    log(`Closing count (${localDate(restaurant.timezone, 0)})`);
    await closingCount(db, api.manager, restaurant.id);

    const minutes = ((Date.now() - startedAt) / 60_000).toFixed(1);
    const calls = Object.values(api).reduce((sum, s) => sum + s.calls, 0);
    log(
      `Done in ${minutes} min · ${runner.stats.orders} orders, ${runner.stats.voids} voids, ${runner.stats.bills} bills, ` +
        `${runner.stats.deliveries} goods receipts, ${runner.stats.waste} waste entries · ${calls} API calls`,
    );
    log(
      'Next: open Inventory → Stock count as Meera (manager@gmail.com), submit the closing count, then open Loss Detective and press Analyse.',
    );
  } finally {
    // Also after a failure, so the next run can clear a half-written one.
    if (ledger) {
      await ledger
        .sweep(db)
        .catch((error: unknown) => log(`Could not finish the run ledger: ${describeError(error)}`));
    }
    await db.$disconnect();
  }
}

async function playDay(runner: ScenarioRunner, day: PlannedDay): Promise<void> {
  const tagged = day.orders.flatMap((o) => o.voids.filter((v) => v.tag)).length;
  log(
    `${day.date} ${WEEKDAY[day.weekday]} · ${day.orders.length} orders${day.deliveries.length ? ' · delivery' : ''}${day.waste.length ? ' · waste' : ''}${tagged ? ' · story events' : ''}`,
  );
  await runner.playDay(day);
}

async function buildLookup(
  db: PrismaClient,
  api: Sessions,
  restaurantId: string,
  restaurant: Lookup['restaurant'],
): Promise<Lookup> {
  const [menu, stock, voidReasons, wasteReasons, section, captains] = await Promise.all([
    db.menuItem.findMany({
      where: { restaurantId, name: { in: DISHES }, isActive: true, isAvailable: true },
      select: { id: true, name: true },
    }),
    db.stockItem.findMany({
      where: { restaurantId },
      select: { id: true, name: true, baseUnit: true },
    }),
    db.voidReason.findMany({
      where: { restaurantId, scope: 'ITEM' },
      select: { id: true, name: true },
    }),
    db.wasteReason.findMany({ where: { restaurantId }, select: { id: true, name: true } }),
    db.diningSection.findFirst({ where: { restaurantId, name: 'Terrace' }, select: { id: true } }),
    db.user.findMany({
      where: { restaurantId, email: { in: ['captain@gmail.com', 'captain2@gmail.com'] } },
      select: { id: true, email: true },
    }),
  ]);
  const missing = DISHES.filter((dish) => !menu.some((item) => item.name === dish));
  if (missing.length) {
    throw new Error(`Menu items missing, inactive or unavailable: ${missing.join(', ')}`);
  }
  if (!section) throw new Error('Dining section "Terrace" not found');

  // Suppliers: whoever delivered the ingredient last, else the first supplier.
  const suppliers = new Map<string, string>();
  const fallback = await db.inventorySupplier.findFirst({
    where: { restaurantId },
    select: { id: true },
  });
  for (const item of stock) {
    const last = await db.inventoryReceiptLine.findFirst({
      where: { stockItemId: item.id },
      orderBy: { receipt: { createdAt: 'desc' } },
      select: { receipt: { select: { supplierId: true } } },
    });
    const supplierId = last?.receipt.supplierId ?? fallback?.id;
    if (supplierId) suppliers.set(item.name, supplierId);
  }

  // The scenario's own tables on the Terrace, so the live floor and its reservations are untouched.
  const captainId = {
    karan: captains.find((u) => u.email === 'captain@gmail.com')!.id,
    rohan: captains.find((u) => u.email === 'captain2@gmail.com')!.id,
  };
  const tables: Lookup['tables'] = { karan: [], rohan: [] };
  for (const captain of ['karan', 'rohan'] as const) {
    for (const tableNumber of TABLES[captain]) {
      const existing = await db.restaurantTable.findFirst({
        where: { restaurantId, tableNumber },
        select: { id: true, captainUserId: true, currentStatus: { select: { code: true } } },
      });
      let id = existing?.id;
      if (!existing || !id) {
        const created = await api.manager.post<{ id: string }>('/tables', {
          tableNumber,
          capacity: 6,
          sectionId: section.id,
          captainUserId: captainId[captain],
        });
        id = created.id;
      } else {
        if (existing.captainUserId !== captainId[captain]) {
          await api.manager.patch(`/tables/${id}/captain`, { captainUserId: captainId[captain] });
        }
        if (existing.currentStatus?.code !== 'AVAILABLE') {
          await api.manager.patch(`/tables/${id}/status`, {
            statusCode: 'AVAILABLE',
            reason: 'Scenario setup: reset table',
          });
        }
      }
      tables[captain].push({ id, number: tableNumber });
    }
  }

  return {
    restaurant,
    dishes: new Map(menu.map((item) => [item.name, item.id])),
    stockItems: new Map(stock.map((item) => [item.name, { id: item.id, baseUnit: item.baseUnit }])),
    suppliers,
    voidReasons: new Map(voidReasons.map((reason) => [reason.name, reason.id])),
    wasteReasons: new Map(wasteReasons.map((reason) => [reason.name, reason.id])),
    tables,
  };
}

/** An ingredient set up without a price (as onboarding allows), so its loss has no ₹ value. */
async function addSaffron(
  db: PrismaClient,
  manager: ApiSession,
  runner: ScenarioRunner,
  day: PlannedDay,
  lookup: Lookup,
): Promise<void> {
  if (lookup.stockItems.has('Saffron')) return;
  const at = localTime(day.date, 11 * 60, lookup.restaurant.timezone);
  runner.timeline.begin(at);
  const item = await manager.post<{ id: string }>('/inventory/items', {
    name: 'Saffron',
    sku: 'SAF-01',
    baseUnit: 'G',
    reorderLevel: '10',
    storageArea: 'Dry store',
  });
  await manager.post(`/inventory/items/${item.id}/opening`, {
    quantity: '50',
    unitCost: '0',
    reason: 'Opening stock',
  });
  await db.stockItem.update({ where: { id: item.id }, data: { averageUnitCost: null } });
  runner.timeline.mark(new Date(at.getTime() + 10 * 60_000));
  await applyTimeline(db, lookup.restaurant, runner.timeline);
  lookup.stockItems.set('Saffron', { id: item.id, baseUnit: 'G' });
  log('  added Saffron (no purchase price)');
}

/** A new ingredient after the opening count: its first count is the closing one. */
async function addTruffleOil(
  manager: ApiSession,
  runner: ScenarioRunner,
  day: PlannedDay,
  lookup: Lookup,
): Promise<void> {
  if (lookup.stockItems.has('Truffle Oil')) return;
  const at = localTime(day.date, 11 * 60, lookup.restaurant.timezone);
  runner.timeline.begin(at);
  const item = await manager.post<{ id: string }>('/inventory/items', {
    name: 'Truffle Oil',
    sku: 'TRF-01',
    baseUnit: 'ML',
    reorderLevel: '100',
    unitVolumeMl: '250',
    storageArea: 'Dry store',
  });
  await manager.post(`/inventory/items/${item.id}/opening`, {
    quantity: '500',
    unitCost: '4.8',
    reason: 'Opening stock',
  });
  runner.timeline.mark(new Date(at.getTime() + 10 * 60_000));
  lookup.stockItems.set('Truffle Oil', { id: item.id, baseUnit: 'ML' });
  log('  added Truffle Oil (new ingredient)');
}

main().catch((error: unknown) => {
  process.stderr.write(`\nScenario failed: ${describeError(error)}\n`);
  process.exitCode = 1;
});
