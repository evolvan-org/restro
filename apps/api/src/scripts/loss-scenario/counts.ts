import { Prisma, type PrismaClient } from '@rms/db';

import { computeVariance, splitSales } from '../../loss/engine/variance';
import { LossAnalysisContext } from '../../loss/loss-analysis.repository';
import type { ApiSession } from './api-client';
import { log } from './support';

type Sheet = {
  id: string;
  areas: { items: { stockItemId: string; name: string; baseUnit: string }[] }[];
};

/**
 * Planned gaps for the closing count, as a share of what the engine says was used (theoretical),
 * except paneer, whose gap is sized so the suspicious voids explain 71 % of it.
 */
const GAPS: Record<
  string,
  { share?: number; absolute?: number; voidShare?: number; expect: string }
> = {
  Paneer: { voidShare: 0.71, expect: 'CRITICAL · case, HIGH confidence, names Karan + Meera' },
  Chicken: { share: 0.13, expect: 'CRITICAL · case, LOW confidence (no void pattern)' },
  Prawns: { share: 0.12, expect: 'CRITICAL · case with the short supplier delivery' },
  Butter: { share: 0.06, expect: 'WATCH' },
  Onion: { share: 0.015, expect: 'OK (within tolerance)' },
  Cream: { share: 0.01, expect: 'OK (within tolerance)' },
  Cheese: { share: -0.08, expect: 'CHECK (surplus)' },
  Saffron: { absolute: 6, expect: 'NEEDS_COST (no purchase price)' },
};

async function sheetItems(
  api: ApiSession,
  countId: string,
): Promise<Sheet['areas'][number]['items']> {
  const sheet = await api.get<Sheet>(`/stock-counts/${countId}`);
  return sheet.areas.flatMap((area) => area.items);
}

const q3 = (value: Prisma.Decimal): string =>
  Prisma.Decimal.max(value, 0).toDecimalPlaces(3).toFixed(3);

/** Opening count: what each ingredient's ledger held at `at`, then submitted. */
export async function firstCount(
  db: PrismaClient,
  api: ApiSession,
  restaurantId: string,
  at: Date,
): Promise<void> {
  const count = await api.post<{ id: string }>('/stock-counts', { note: 'Opening count' });
  const items = await sheetItems(api, count.id);
  const later = await db.stockMovement.groupBy({
    by: ['stockItemId'],
    where: { restaurantId, createdAt: { gt: at } },
    _sum: { quantity: true },
  });
  const after = new Map(
    later.map((row) => [row.stockItemId, row._sum.quantity ?? new Prisma.Decimal(0)]),
  );
  const stock = await db.stockItem.findMany({
    where: { id: { in: items.map((item) => item.stockItemId) } },
    select: { id: true, currentStock: true },
  });
  for (const row of stock) {
    const balance = row.currentStock.minus(after.get(row.id) ?? 0);
    const item = items.find((entry) => entry.stockItemId === row.id)!;
    await api.put(`/stock-counts/${count.id}/lines/${row.id}`, {
      quantity: q3(balance),
      unit: item.baseUnit,
    });
  }
  await api.post(`/stock-counts/${count.id}/submit`, {});
  log(`  opening count submitted · ${items.length} ingredients`);
}

/**
 * Closing count, left as a DRAFT. Each line is what the engine expects on hand (opening + received
 * − waste − used) minus the planned gap, so only the scenario ingredients show a difference.
 */
export async function closingCount(
  db: PrismaClient,
  api: ApiSession,
  restaurantId: string,
): Promise<string> {
  const count = await api.post<{ id: string; number: number }>('/stock-counts', {
    note: 'Closing count',
  });
  const items = await sheetItems(api, count.id);
  const stock = new Map(
    (
      await db.stockItem.findMany({
        where: { id: { in: items.map((item) => item.stockItemId) } },
        select: { id: true, currentStock: true },
      })
    ).map((row) => [row.id, row.currentStock]),
  );
  // Rough first pass so every line exists and has a window, then the exact figure.
  for (const item of items) {
    await api.put(`/stock-counts/${count.id}/lines/${item.stockItemId}`, {
      quantity: q3(stock.get(item.stockItemId) ?? new Prisma.Decimal(0)),
      unit: item.baseUnit,
    });
  }

  const engine = new LossAnalysisContext(db, restaurantId);
  const [thresholds, lines, totals, sales] = await Promise.all([
    engine.thresholds(),
    engine.lines(count.id),
    engine.windowTotals(count.id),
    engine.windowSales(count.id),
  ]);
  const zero = new Prisma.Decimal(0);
  const preview: { name: string; status: string; gap: string; waste: string; expect: string }[] =
    [];
  let clamped = 0;

  for (const line of lines) {
    const item = items.find((entry) => entry.stockItemId === line.stockItemId)!;
    if (!line.previous) {
      preview.push({
        name: item.name,
        waste: '—',
        status: 'FIRST_COUNT',
        gap: '—',
        expect: 'FIRST_COUNT (new since the opening count)',
      });
      continue;
    }
    const window = totals.get(line.id) ?? { received: zero, waste: zero };
    const lineSales = sales.get(line.id) ?? [];
    const split = splitSales(lineSales);
    const expected = line.previous.countedQuantity
      .plus(window.received)
      .minus(window.waste)
      .minus(split.theoretical);
    const plan = GAPS[item.name];
    const voided = split.outcomes.unresolved.plus(split.outcomes.servedElsewhere);
    const gap = !plan
      ? zero
      : plan.voidShare
        ? voided.div(plan.voidShare)
        : plan.absolute !== undefined
          ? new Prisma.Decimal(plan.absolute)
          : split.theoretical.mul(plan.share ?? 0);
    const closing = expected.minus(gap);
    if (closing.isNegative()) clamped += 1;
    const quantity = q3(closing);
    await api.put(`/stock-counts/${count.id}/lines/${line.stockItemId}`, {
      quantity,
      unit: item.baseUnit,
    });

    if (plan) {
      const result = computeVariance({
        closing: new Prisma.Decimal(quantity),
        countedAt: new Date(),
        previous: line.previous,
        received: window.received,
        waste: window.waste,
        sales: lineSales,
        unitCost: line.averageUnitCost,
        tolerancePct: line.lossTolerancePct ?? thresholds.lossTolerancePct,
        criticalPct: thresholds.lossCriticalPct,
        criticalMinAmount: thresholds.lossCriticalMinAmount,
      });
      const share =
        result.variance && !result.variance.isZero()
          ? ` · voids ${voided.div(result.variance).mul(100).toFixed(0)}% of gap`
          : '';
      preview.push({
        name: item.name,
        status: result.status,
        gap: `${result.variance?.toFixed() ?? '—'} ${item.baseUnit.toLowerCase()} (${result.variancePct?.toFixed(1) ?? '—'}%)${result.lossAmount ? ` ₹${result.lossAmount.toFixed(0)}` : ''}${item.name === 'Paneer' ? share : ''}`,
        waste: window.waste.isZero()
          ? 'none'
          : `${window.waste.toFixed()} ${item.baseUnit.toLowerCase()}`,
        expect: plan.expect,
      });
    }
  }

  log(
    `  closing count CS-${String(count.number).padStart(4, '0')} filled · ${items.length} lines · left as DRAFT`,
  );
  if (clamped) log(`  note: ${clamped} line(s) would have gone below zero and were counted as 0`);
  // All waste logged since the opening count (the scenario's and anything already there).
  const windowStart = lines.find((line) => line.previous)?.previous?.countedAt;
  if (windowStart) {
    const logged = await db.wasteEntry.groupBy({
      by: ['reasonName'],
      where: { restaurantId, createdAt: { gt: windowStart } },
      _count: { _all: true },
      _sum: { countedCost: true },
    });
    const entries = logged.reduce((sum, row) => sum + row._count._all, 0);
    log(`  waste logged since the opening count: ${entries} entries (subtracted before any gap)`);
    for (const row of logged.sort((a, b) => b._count._all - a._count._all)) {
      log(
        `    ${row.reasonName.padEnd(22)} ${String(row._count._all).padStart(3)} × ₹${(row._sum.countedCost ?? new Prisma.Decimal(0)).toFixed(0)}`,
      );
    }
  }
  log('  what Submit should show:');
  for (const row of preview)
    log(
      `    ${row.name.padEnd(12)} ${row.status.padEnd(11)} ${row.gap.padEnd(42)} waste ${row.waste.padEnd(10)} expected: ${row.expect}`,
    );
  return count.id;
}
