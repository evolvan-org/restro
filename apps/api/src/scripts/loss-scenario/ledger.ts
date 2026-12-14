import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { stockCountLabel } from '@rms/api-contract';
import { Prisma, type PrismaClient } from '@rms/db';

import { log } from './support';

/*
 * What a scenario run wrote, so the next run can take it all out again before replaying the story.
 *
 * Every row the run creates is recorded by id as it is backdated (`applyTimeline`), plus a final
 * sweep for what was written after the last backdate (the closing count). A reset deletes those
 * rows and everything that hangs off them (found through the database's foreign keys, so rows made
 * later in the app, like an analysis of the closing count or a void resolved by hand, go too), puts
 * the stock they moved back, and restores what the run changed on rows it didn't create.
 *
 * Kept as a file next to the waste photos (`apps/api/data`, git-ignored), one per database and
 * restaurant. A ledger from an earlier database (reset and reseeded since) is ignored.
 */

type StockSnapshot = {
  id: string;
  averageUnitCost: string | null;
  recountFlaggedAt: string | null;
};

type LedgerFile = {
  version: 1;
  database: string;
  restaurantId: string;
  restaurantCreatedAt: string;
  startedAt: string;
  finishedAt: string | null;
  /** Table name → ids of rows the run created. */
  rows: Record<string, string[]>;
  /** Stock items as they were before the run (cost and recount flag aren't derived from rows). */
  stockBefore: StockSnapshot[];
  /** Waste that was already awaiting review, which the run acknowledged. */
  acknowledgedWaste: string[];
};

type Restaurant = { id: string; createdAt: Date };

const API_ROOT = resolve(__dirname, '../../..');
const DIR = resolve(API_ROOT, 'data/loss-scenario');
const CHUNK = 5_000;

/** Tables with no restaurant_id: scoped to the restaurant through their parent row. */
const PARENT_SCOPE: Readonly<Record<string, { column: string; parent: string }>> = {
  order_items: { column: 'order_id', parent: 'orders' },
  kot_items: { column: 'kot_id', parent: 'kots' },
  payments: { column: 'bill_id', parent: 'bills' },
  stock_count_lines: { column: 'count_id', parent: 'stock_counts' },
};

/** A WHERE prefix keeping `table`'s rows to one restaurant, so other tenants are never touched. */
export function tenantFilter(table: string, restaurantId: string): string {
  const scope = PARENT_SCOPE[table];
  return scope
    ? `"${scope.column}" IN (SELECT "id" FROM "${scope.parent}" WHERE "restaurant_id" = '${restaurantId}'::uuid) AND`
    : `"restaurant_id" = '${restaurantId}'::uuid AND`;
}

/** Tables swept at the end of a run for rows written after its last backdate (anchor column). */
export const SWEEP_TABLES: readonly { table: string; anchor: string }[] = [
  { table: 'stock_items', anchor: 'created_at' },
  { table: 'stock_counts', anchor: 'created_at' },
  { table: 'stock_count_lines', anchor: 'created_at' },
  { table: 'notifications', anchor: 'created_at' },
  { table: 'loss_flags', anchor: 'created_at' },
  { table: 'loss_analyses', anchor: 'created_at' },
  { table: 'loss_variances', anchor: 'created_at' },
];

export class Ledger {
  private constructor(
    private readonly path: string,
    private readonly data: LedgerFile,
  ) {}

  /** The previous run on this database and restaurant, if one was recorded. */
  static previous(database: string, restaurant: Restaurant): Ledger | null {
    const path = Ledger.file(database, restaurant.id);
    if (!existsSync(path)) return null;
    const data = JSON.parse(readFileSync(path, 'utf8')) as LedgerFile;
    if (data.version !== 1 || data.restaurantCreatedAt !== restaurant.createdAt.toISOString()) {
      log('  (a scenario ledger from an earlier database was found and ignored)');
      rmSync(path, { force: true });
      return null;
    }
    return new Ledger(path, data);
  }

  /** Starts recording a run: snapshots what the run may change on rows it doesn't create. */
  static async start(db: PrismaClient, database: string, restaurant: Restaurant): Promise<Ledger> {
    const stock = await db.stockItem.findMany({
      where: { restaurantId: restaurant.id },
      select: { id: true, averageUnitCost: true, recountFlaggedAt: true },
    });
    const ledger = new Ledger(Ledger.file(database, restaurant.id), {
      version: 1,
      database,
      restaurantId: restaurant.id,
      restaurantCreatedAt: restaurant.createdAt.toISOString(),
      startedAt: new Date().toISOString(),
      finishedAt: null,
      rows: {},
      stockBefore: stock.map((item) => ({
        id: item.id,
        averageUnitCost: item.averageUnitCost?.toString() ?? null,
        recountFlaggedAt: item.recountFlaggedAt?.toISOString() ?? null,
      })),
      acknowledgedWaste: [],
    });
    ledger.save();
    return ledger;
  }

  private static file(database: string, restaurantId: string): string {
    return resolve(DIR, `${database.replace(/[^\w-]/g, '_')}-${restaurantId}.json`);
  }

  get startedAt(): Date {
    return new Date(this.data.startedAt);
  }

  record(table: string, ids: readonly string[]): void {
    if (!ids.length) return;
    const known = new Set(this.data.rows[table] ?? []);
    for (const id of ids) known.add(id);
    this.data.rows[table] = [...known];
    this.save();
  }

  acknowledged(ids: readonly string[]): void {
    this.data.acknowledgedWaste.push(...ids);
    this.save();
  }

  /** Records rows written since the run started that no backdate picked up. */
  async sweep(db: PrismaClient): Promise<void> {
    for (const { table, anchor } of SWEEP_TABLES) {
      const scope = tenantFilter(table, this.data.restaurantId);
      const rows = await db.$queryRawUnsafe<{ id: string }[]>(
        `SELECT "id"::text AS id FROM "${table}" WHERE ${scope} "${anchor}" >= $1::timestamptz`,
        this.data.startedAt,
      );
      this.record(
        table,
        rows.map((row) => row.id),
      );
    }
    this.data.finishedAt = new Date().toISOString();
    this.save();
  }

  private save(): void {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.data));
  }

  /** Takes the recorded run out of the database, then forgets it. */
  async reset(db: PrismaClient): Promise<void> {
    const restaurantId = this.data.restaurantId;
    const summary = await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'inventory:' + restaurantId}, 0))`;
        const graph = await foreignKeys(tx);
        const doomed = await collect(tx, graph, restaurantId, this.data.rows);
        const stock = await stockEffects(tx, doomed);
        await deleteAll(tx, graph, doomed);
        await restoreStock(tx, restaurantId, stock, this.data.stockBefore, doomed);
        if (this.data.acknowledgedWaste.length) {
          await tx.wasteEntry.updateMany({
            where: {
              restaurantId,
              id: { in: this.data.acknowledgedWaste },
              status: 'ACKNOWLEDGED',
            },
            data: { status: 'NEEDS_REVIEW', reviewedById: null, reviewedAt: null },
          });
        }
        return doomed;
      },
      { timeout: 600_000, maxWait: 60_000 },
    );
    removeWastePhotos(restaurantId, summary.get('waste_entries'));
    rmSync(this.path, { force: true });
    const count = (table: string): number => summary.get(table)?.size ?? 0;
    const total = [...summary.values()].reduce((sum, ids) => sum + ids.size, 0);
    log(
      `Previous run cleared · ${count('orders')} orders, ${count('kot_item_voids')} voids, ${count('bills')} bills, ` +
        `${count('waste_entries')} waste entries, ${count('inventory_receipts')} goods receipts, ` +
        `${count('stock_counts')} counts, ${count('loss_analyses')} analyses, ${count('loss_flags')} flags ` +
        `(${total} rows), stock put back`,
    );
  }
}

// ---- Reset internals ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;
type ForeignKey = { child: string; column: string; parent: string };
type Graph = { keys: ForeignKey[]; withId: Set<string> };
type Doomed = Map<string, Set<string>>;

/** Single-column foreign keys onto an `id` column, and which tables have an `id` of their own. */
async function foreignKeys(tx: Tx): Promise<Graph> {
  const keys = await tx.$queryRaw<ForeignKey[]>`
    SELECT child.relname AS child, attr.attname AS column, parent.relname AS parent
    FROM pg_constraint con
    JOIN pg_class child ON child.oid = con.conrelid
    JOIN pg_class parent ON parent.oid = con.confrelid
    JOIN pg_namespace ns ON ns.oid = child.relnamespace AND ns.nspname = 'public'
    JOIN pg_attribute attr ON attr.attrelid = con.conrelid AND attr.attnum = con.conkey[1]
    JOIN pg_attribute ref ON ref.attrelid = con.confrelid AND ref.attnum = con.confkey[1]
    WHERE con.contype = 'f' AND cardinality(con.conkey) = 1 AND ref.attname = 'id'`;
  const tables = await tx.$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'id'`;
  return { keys, withId: new Set(tables.map((row) => row.table_name)) };
}

function add(doomed: Doomed, table: string, ids: readonly string[]): string[] {
  const set = doomed.get(table) ?? new Set<string>();
  doomed.set(table, set);
  const fresh = ids.filter((id) => !set.has(id));
  for (const id of fresh) set.add(id);
  return fresh;
}

async function ids(tx: Tx, sql: string, values: unknown[]): Promise<string[]> {
  return (await tx.$queryRawUnsafe<{ id: string }[]>(sql, ...values)).map((row) => row.id);
}

/**
 * The recorded rows that still exist, plus every row that references them (any depth), plus:
 * waste entries a doomed void points at, movements of a count being removed ("Apply to stock"),
 * batches a doomed movement created, and notifications about doomed rows.
 */
async function collect(
  tx: Tx,
  graph: Graph,
  restaurantId: string,
  recorded: Record<string, string[]>,
): Promise<Doomed> {
  const doomed: Doomed = new Map();
  const queue: { table: string; ids: string[] }[] = [];
  const push = (table: string, found: readonly string[]): void => {
    const fresh = add(doomed, table, found);
    if (fresh.length) queue.push({ table, ids: fresh });
  };
  for (const [table, list] of Object.entries(recorded)) {
    for (let i = 0; i < list.length; i += CHUNK) {
      push(
        table,
        await ids(tx, `SELECT "id"::text AS id FROM "${table}" WHERE "id" = ANY($1::uuid[])`, [
          list.slice(i, i + CHUNK),
        ]),
      );
    }
  }

  while (queue.length) {
    const { table, ids: parents } = queue.shift()!;
    for (const key of graph.keys.filter((k) => k.parent === table && graph.withId.has(k.child))) {
      push(
        key.child,
        await ids(
          tx,
          `SELECT "id"::text AS id FROM "${key.child}" WHERE "${key.column}" = ANY($1::uuid[])`,
          [parents],
        ),
      );
    }
    if (table === 'kot_item_voids') {
      push(
        'waste_entries',
        await ids(
          tx,
          `SELECT "waste_entry_id"::text AS id FROM "kot_item_voids"
           WHERE "id" = ANY($1::uuid[]) AND "waste_entry_id" IS NOT NULL`,
          [parents],
        ),
      );
    }
    if (table === 'stock_counts') {
      const counts = await tx.stockCount.findMany({
        where: { id: { in: parents } },
        select: { number: true },
      });
      push(
        'stock_movements',
        await ids(
          tx,
          `SELECT "id"::text AS id FROM "stock_movements"
           WHERE "restaurant_id" = $1::uuid AND "kind" = 'ADJUSTMENT' AND "reason" = ANY($2::text[])`,
          [restaurantId, counts.map((count) => `Stock count ${stockCountLabel(count.number)}`)],
        ),
      );
    }
    if (table === 'stock_movements') {
      push(
        'stock_batches',
        await ids(
          tx,
          `SELECT b."id"::text AS id FROM "stock_movements" m JOIN "stock_batches" b ON b."id" = m."batch_id"
           WHERE m."id" = ANY($1::uuid[]) AND m."quantity" > 0 AND m."kind" <> 'SALE_REVERSAL'
             AND abs(extract(epoch FROM b."received_at" - m."created_at")) < 2`,
          [parents],
        ),
      );
    }
    if (graph.withId.has('notifications') && table !== 'notifications') {
      push(
        'notifications',
        await ids(
          tx,
          `SELECT "id"::text AS id FROM "notifications"
           WHERE "restaurant_id" = $1::uuid AND "entity_id" = ANY($2::uuid[])`,
          [restaurantId, parents],
        ),
      );
    }
  }
  for (const [table, set] of doomed) if (!set.size) doomed.delete(table);
  return doomed;
}

type StockEffects = {
  items: Map<string, Prisma.Decimal>;
  batches: Map<string, Prisma.Decimal>;
};

/** What the doomed movements did to stock that survives the reset. */
async function stockEffects(tx: Tx, doomed: Doomed): Promise<StockEffects> {
  const movements = [...(doomed.get('stock_movements') ?? [])];
  const items = new Map<string, Prisma.Decimal>();
  const batches = new Map<string, Prisma.Decimal>();
  const zero = new Prisma.Decimal(0);
  for (let i = 0; i < movements.length; i += CHUNK) {
    const rows = await tx.stockMovement.findMany({
      where: { id: { in: movements.slice(i, i + CHUNK) } },
      select: { stockItemId: true, batchId: true, quantity: true },
    });
    for (const row of rows) {
      items.set(row.stockItemId, (items.get(row.stockItemId) ?? zero).plus(row.quantity));
      if (row.batchId)
        batches.set(row.batchId, (batches.get(row.batchId) ?? zero).plus(row.quantity));
    }
  }
  return { items, batches };
}

/** Children before parents, following the foreign keys between the doomed tables. */
async function deleteAll(tx: Tx, graph: Graph, doomed: Doomed): Promise<void> {
  const pending = new Set(doomed.keys());
  while (pending.size) {
    const ready = [...pending].filter(
      (table) =>
        !graph.keys.some(
          (key) => key.parent === table && key.child !== table && pending.has(key.child),
        ),
    );
    if (!ready.length) {
      throw new Error(`Cannot order the reset: foreign-key cycle among ${[...pending].join(', ')}`);
    }
    for (const table of ready) {
      // Rows without an id of their own (link tables) that point at this table go first.
      for (const key of graph.keys.filter(
        (k) => k.parent === table && !graph.withId.has(k.child),
      )) {
        await deleteChunks(tx, key.child, key.column, doomed.get(table)!);
      }
      await deleteChunks(tx, table, 'id', doomed.get(table)!);
      pending.delete(table);
    }
  }
}

async function deleteChunks(
  tx: Tx,
  table: string,
  column: string,
  set: Set<string>,
): Promise<void> {
  const list = [...set];
  for (let i = 0; i < list.length; i += CHUNK) {
    await tx.$executeRawUnsafe(
      `DELETE FROM "${table}" WHERE "${column}" = ANY($1::uuid[])`,
      list.slice(i, i + CHUNK),
    );
  }
}

/** Balances and batches lose what the deleted movements added; cost and flags go back. */
async function restoreStock(
  tx: Tx,
  restaurantId: string,
  effects: StockEffects,
  before: StockSnapshot[],
  doomed: Doomed,
): Promise<void> {
  const goneItems = doomed.get('stock_items') ?? new Set<string>();
  const goneBatches = doomed.get('stock_batches') ?? new Set<string>();
  for (const [id, delta] of effects.items) {
    if (goneItems.has(id) || delta.isZero()) continue;
    await tx.stockItem.updateMany({
      where: { id, restaurantId },
      data: { currentStock: { decrement: delta } },
    });
  }
  for (const [id, delta] of effects.batches) {
    if (goneBatches.has(id) || delta.isZero()) continue;
    await tx.stockBatch.updateMany({
      where: { id, restaurantId },
      data: { quantityRemaining: { decrement: delta } },
    });
  }
  for (const item of before) {
    await tx.stockItem.updateMany({
      where: { id: item.id, restaurantId },
      data: {
        averageUnitCost:
          item.averageUnitCost === null ? null : new Prisma.Decimal(item.averageUnitCost),
        recountFlaggedAt: item.recountFlaggedAt ? new Date(item.recountFlaggedAt) : null,
      },
    });
  }
}

function removeWastePhotos(restaurantId: string, entries: Set<string> | undefined): void {
  if (!entries?.size) return;
  const root = resolve(
    API_ROOT,
    process.env.WASTE_PHOTO_DIR ?? './data/waste-photos',
    restaurantId,
  );
  for (const id of entries) {
    for (const extension of ['jpg', 'jpeg', 'png', 'webp', 'heic']) {
      rmSync(resolve(root, `${id}.${extension}`), { force: true });
    }
  }
}
