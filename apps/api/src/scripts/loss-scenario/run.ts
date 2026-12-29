import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { PrismaClient } from '@rms/db';

import { ApiError, type ApiSession } from './api-client';
import { applyTimeline, type Restaurant, Timeline } from './backdate';
import type {
  Captain,
  PlannedDay,
  PlannedOrder,
  PlannedVoid,
  PlannedWaste,
  SupplyUnit,
} from './plan';
import { localTime, log } from './support';

export type Sessions = {
  manager: ApiSession;
  karan: ApiSession;
  rohan: ApiSession;
  kitchen: ApiSession;
  reception: ApiSession;
};

/** Ids the plan refers to by name, looked up once. */
export type Lookup = {
  restaurant: Restaurant;
  dishes: Map<string, string>;
  stockItems: Map<string, { id: string; baseUnit: string | null }>;
  suppliers: Map<string, string>;
  voidReasons: Map<string, string>;
  wasteReasons: Map<string, string>;
  tables: Record<Captain, { id: string; number: string }[]>;
};

const PHOTO = readFileSync(
  resolve(__dirname, '../../../../../packages/db/src/seed/assets/waste-kitchen.jpg'),
);

const GUESTS = [
  'Aarav Shah',
  'Diya Iyer',
  'Kabir Mehta',
  'Ananya Rao',
  'Vihaan Nair',
  'Isha Kapoor',
  'Arjun Das',
  'Meher Gill',
  'Reyansh Jain',
  'Saanvi Bose',
  'Advik Menon',
  'Kiara Sethi',
  'Ishaan Roy',
  'Myra Pillai',
  'Dhruv Malhotra',
  'Aditi Kulkarni',
  'Rudra Chawla',
  'Navya Reddy',
  'Yash Bhatt',
  'Tara Sen',
];

type OrderItem = { id: string; menuItemId: string };
type Bill = { id: string; totalAmount: string; billNumber: string };
type LoggedWaste = { id: string; escalation: unknown };

export class ScenarioRunner {
  readonly timeline = new Timeline();
  private tableTurn: Record<Captain, number> = { karan: 0, rohan: 0 };
  private guestTurn = 0;
  stats = { orders: 0, voids: 0, bills: 0, deliveries: 0, waste: 0 };

  constructor(
    private readonly db: PrismaClient,
    private readonly api: Sessions,
    private readonly lookup: Lookup,
  ) {}

  private at(date: string, minute: number): Date {
    return localTime(date, minute, this.lookup.restaurant.timezone);
  }

  async playDay(day: PlannedDay): Promise<void> {
    for (const delivery of day.deliveries) {
      this.timeline.begin(this.at(day.date, delivery.minute));
      await this.deliver(delivery.lines, delivery.note);
      this.timeline.mark(this.at(day.date, delivery.minute + 25));
      await applyTimeline(this.db, this.lookup.restaurant, this.timeline);
    }
    for (const entry of day.waste) {
      this.timeline.begin(this.at(day.date, entry.minute));
      const logged = await this.logWaste(entry);
      this.timeline.mark(this.at(day.date, entry.minute + 2));
      if (entry.tag) log(`    waste · ${entry.tag}`);
      // Over the restaurant's limits: escalated, acknowledged by the manager next morning.
      if (logged.escalation) {
        this.timeline.begin(this.at(day.date, 24 * 60 + 10 * 60));
        await this.api.manager.post(`/waste/entries/${logged.id}/review`, {
          action: 'ACKNOWLEDGE',
        });
        this.timeline.mark(this.at(day.date, 24 * 60 + 10 * 60 + 5));
        log('    waste · escalated, acknowledged by Meera next morning');
      }
      await applyTimeline(this.db, this.lookup.restaurant, this.timeline);
    }
    // One service at a time: orders run back to back in real time, so the live repeated-voids
    // check sees the whole shift, then the shift is moved to its day in one go.
    for (const service of [
      day.orders.filter((o) => o.seatMinute < 17 * 60),
      day.orders.filter((o) => o.seatMinute >= 17 * 60),
    ]) {
      for (const order of service) await this.playOrder(day.date, order);
      await applyTimeline(this.db, this.lookup.restaurant, this.timeline);
    }
  }

  // ---- One table, seat to settle ------------------------------------------------------------

  private async playOrder(date: string, plan: PlannedOrder): Promise<void> {
    const start = this.at(date, plan.seatMinute);
    const sim = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
    const captain = this.api[plan.captain];
    const pool = this.lookup.tables[plan.captain];
    const table = pool[this.tableTurn[plan.captain]++ % pool.length]!;
    const guest = GUESTS[this.guestTurn++ % GUESTS.length]!;

    this.timeline.begin(start);
    const phoneNumber = `98${String(4500000 + (this.guestTurn % 180)).padStart(8, '0')}`;
    // Every walk-in needs a phone code (REST-179), which a script can't answer. The manager may
    // continue without one, so Meera seats the guests and is recorded as the approver.
    const walkIn = await this.api.manager.post<{ id: string }>('/reservations/walk-ins', {
      guestName: guest,
      phoneNumber,
      phoneOverride: {},
      partySize: plan.guests,
      tableId: table.id,
    });
    this.timeline.mark(sim(1));
    const order = await captain.post<{ id: string }>('/orders', {
      tableId: table.id,
      reservationId: walkIn.id,
      guestCount: plan.guests,
    });
    const items: OrderItem[] = [];
    for (const line of plan.lines) {
      const menuItemId = this.lookup.dishes.get(line.dish);
      if (!menuItemId) throw new Error(`Dish "${line.dish}" is not on John's Bistro's menu`);
      const added = await captain.post<{ item: OrderItem }>(`/orders/${order.id}/items`, {
        menuItemId,
        quantity: line.quantity,
      });
      items.push(added.item);
    }
    this.timeline.mark(sim(5));
    await captain.post(`/orders/${order.id}/kots`, {});
    this.timeline.mark(sim(6));

    const byStage = (stage: PlannedVoid['stage']) => plan.voids.filter((v) => v.stage === stage);
    const voidIds = new Map<PlannedVoid, string>();
    await this.voidItems(order.id, items, byStage('PENDING'), captain, voidIds);
    this.timeline.mark(sim(8));

    await this.moveKots(order.id, 'START');
    this.timeline.mark(sim(11));
    await this.voidItems(order.id, items, byStage('PREPARING'), this.api.manager, voidIds);
    this.timeline.mark(sim(16));
    await this.moveKots(order.id, 'READY');
    this.timeline.mark(sim(28));
    await this.voidItems(order.id, items, byStage('READY'), this.api.manager, voidIds);
    this.timeline.mark(sim(31));
    await this.moveKots(order.id, 'SERVE');
    this.timeline.mark(sim(34));
    await this.voidItems(order.id, items, byStage('COMPLETED'), this.api.manager, voidIds);
    this.timeline.mark(sim(47));
    for (const [planned, voidId] of voidIds) await this.resolve(planned, voidId, items);
    this.timeline.mark(sim(58));

    let bill = await captain.post<Bill>(`/orders/${order.id}/bill`, {});
    this.timeline.mark(sim(72));
    if (plan.discount) {
      bill = await this.api.manager.patch<Bill>(`/bills/${bill.id}`, {
        discount: { type: 'PERCENT', value: String(plan.discount.pct) },
        discountReason: plan.discount.reason,
      });
      this.timeline.mark(sim(74));
    }
    if (plan.cancelFirstBill) {
      await this.api.manager.patch(`/bills/${bill.id}/cancel`, { reason: plan.cancelFirstBill });
      this.timeline.mark(sim(78));
      bill = await captain.post<Bill>(`/orders/${order.id}/bill`, {});
      this.timeline.mark(sim(84));
    }
    await this.pay(bill, plan.payment);
    this.timeline.mark(sim(88));
    await this.api.manager.patch(`/tables/${table.id}/status`, {
      statusCode: 'AVAILABLE',
      reason: 'Guests left, table cleared',
    });
    this.timeline.mark(sim(100));
    this.stats.orders += 1;
    this.stats.bills += plan.cancelFirstBill ? 2 : 1;
  }

  /** Moves every dish still on the order's tickets one step, as the station screens do. */
  private async moveKots(orderId: string, action: 'START' | 'READY' | 'SERVE'): Promise<void> {
    const kots = await this.db.kot.findMany({
      where: { orderId, voidedAt: null, status: { not: 'COMPLETED' } },
      select: {
        id: true,
        items: {
          select: { id: true, quantity: true, voidedQuantity: true, readyQuantity: true },
        },
      },
    });
    for (const kot of kots) {
      const items = kot.items
        .map(({ id, quantity, voidedQuantity, readyQuantity }) => ({
          id,
          active: quantity - voidedQuantity,
          readyQuantity,
        }))
        .filter(({ active }) => active > 0);
      if (items.length === 0) continue;
      await this.api.kitchen.patch(
        `/kots/${kot.id}/items`,
        action === 'START'
          ? { action, itemIds: items.map(({ id }) => id) }
          : action === 'READY'
            ? {
                action,
                items: items.map(({ id, active, readyQuantity }) => ({
                  id,
                  expectedReadyQuantity: readyQuantity,
                  readyQuantity: active,
                })),
              }
            : {
                action,
                items: items.map(({ id, readyQuantity }) => ({ id, quantity: readyQuantity })),
              },
      );
    }
  }

  private async voidItems(
    orderId: string,
    items: OrderItem[],
    voids: PlannedVoid[],
    by: ApiSession,
    ids: Map<PlannedVoid, string>,
  ): Promise<void> {
    for (const planned of voids) {
      const item = items[planned.line]!;
      const result = await by.post<{ voids: { id: string }[] }>(
        `/orders/${orderId}/items/${item.id}/void`,
        {
          quantity: planned.quantity,
          reasonId: this.lookup.voidReasons.get(planned.reason),
          ...(planned.note && { note: planned.note }),
          // Ignored by the API for units the kitchen hadn't started.
          chargeGuest: planned.charged ?? false,
        },
      );
      this.stats.voids += 1;
      if (planned.tag) log(`    void · ${planned.tag}`);
      const voidId = result.voids[0]?.id;
      if (voidId) ids.set(planned, voidId);
    }
  }

  private async resolve(planned: PlannedVoid, voidId: string, items: OrderItem[]): Promise<void> {
    if (planned.stage === 'PENDING' || planned.outcome === 'UNRESOLVED') return;
    if (planned.outcome === 'WASTE') {
      await this.uploadWaste({
        item: {
          subject: 'DISH',
          menuItemId: items[planned.line]!.menuItemId,
          quantity: String(planned.quantity),
        },
        reasonId: this.lookup.wasteReasons.get('Order voided'),
        kotItemVoidId: voidId,
      });
      return;
    }
    await this.api.kitchen.post(`/orders/voids/${voidId}/resolve`, {
      action: planned.outcome,
      ...(planned.outcome === 'SERVED_ELSEWHERE' && { note: 'Given to another table' }),
      ...(planned.outcome === 'GIVEN_TO_GUEST' && { note: 'Packed to go' }),
    });
  }

  private async pay(bill: Bill, method: PlannedOrder['payment']): Promise<void> {
    if (method === 'SPLIT') {
      const cash = (Math.floor(Number(bill.totalAmount) / 2 / 10) * 10).toFixed(2);
      const upi = (Number(bill.totalAmount) - Number(cash)).toFixed(2);
      await this.api.reception.post(`/bills/${bill.id}/payments`, {
        paymentMethod: 'CASH',
        amount: bill.totalAmount,
        tenders: [
          { method: 'CASH', amount: cash },
          { method: 'UPI', amount: upi, referenceNumber: `UPI${Date.now()}` },
        ],
      });
      return;
    }
    await this.api.reception.post(`/bills/${bill.id}/payments`, {
      paymentMethod: method,
      amount: bill.totalAmount,
      ...(method !== 'CASH' && { referenceNumber: `${method}${Date.now()}` }),
    });
  }

  // ---- Inventory ----------------------------------------------------------------------------

  /** A purchase order per supplier, sent, then received against it (short where planned). */
  private async deliver(
    lines: PlannedDay['deliveries'][number]['lines'],
    note?: string,
  ): Promise<void> {
    const bySupplier = new Map<string, typeof lines>();
    for (const line of lines) {
      const supplierId = this.lookup.suppliers.get(line.item);
      if (!supplierId) continue;
      bySupplier.set(supplierId, [...(bySupplier.get(supplierId) ?? []), line]);
    }
    for (const [supplierId, supplierLines] of bySupplier) {
      const cost = async (item: string, unit: SupplyUnit) => {
        const stock = this.lookup.stockItems.get(item)!;
        const row = await this.db.stockItem.findUnique({
          where: { id: stock.id },
          select: { averageUnitCost: true },
        });
        const perBase = Number(row?.averageUnitCost ?? 0.3);
        return (perBase * (unit === 'KG' || unit === 'L' ? 1000 : 1)).toFixed(2);
      };
      const poLines: { stockItemId: string; quantity: string; unitCost: string; unit: string }[] =
        [];
      for (const line of supplierLines) {
        poLines.push({
          stockItemId: this.lookup.stockItems.get(line.item)!.id,
          quantity: String(line.ordered),
          unitCost: await cost(line.item, line.unit),
          unit: line.unit,
        });
      }
      const purchase = await this.api.manager.post<{
        id: string;
        lines: { id: string; stockItem: { id: string } }[];
      }>('/inventory/purchase-orders', { supplierId, notes: '', lines: poLines });
      await this.api.manager.patch(`/inventory/purchase-orders/${purchase.id}/status`, {
        status: 'SENT',
      });
      const short = supplierLines.some((line) => line.received < line.ordered);
      await this.api.manager.post('/inventory/goods-receipts', {
        idempotencyKey: randomUUID(),
        supplierId,
        purchaseOrderId: purchase.id,
        notes: short && note ? note : '',
        lines: supplierLines.map((line, index) => ({
          stockItemId: poLines[index]!.stockItemId,
          quantity: String(line.received),
          unitCost: poLines[index]!.unitCost,
          unit: line.unit,
          batchNumber: `LOT-${purchase.id.slice(0, 6).toUpperCase()}`,
          purchaseOrderLineId: purchase.lines.find(
            (l) => l.stockItem.id === poLines[index]!.stockItemId,
          )!.id,
        })),
      });
      if (short) log(`    delivery · ${note}`);
      this.stats.deliveries += 1;
    }
  }

  private async logWaste(entry: PlannedWaste): Promise<LoggedWaste> {
    const reasonId = this.lookup.wasteReasons.get(entry.reason);
    if (!reasonId) throw new Error(`Waste reason "${entry.reason}" not found`);
    const item =
      entry.item.subject === 'INGREDIENT'
        ? {
            subject: 'INGREDIENT',
            stockItemId: this.lookup.stockItems.get(entry.item.name)!.id,
            quantity: entry.item.quantity,
            unit: entry.item.unit,
          }
        : {
            subject: 'DISH',
            menuItemId: this.lookup.dishes.get(entry.item.name)!,
            quantity: entry.item.quantity,
          };
    return this.uploadWaste({ item, reasonId, ...(entry.note && { note: entry.note }) });
  }

  /**
   * Seeded waste still waiting for review (NEEDS_REVIEW) is acknowledged by the manager, so the
   * count windows are not blocked by it. Its stock was already removed when it was logged, so
   * acknowledging changes no numbers. DISPUTED entries are final in the API, and the engine
   * already leaves them out, so they are not touched.
   */
  async acknowledgeSeededWaste(): Promise<number> {
    const open = await this.db.wasteEntry.findMany({
      where: { restaurantId: this.lookup.restaurant.id, status: 'NEEDS_REVIEW' },
      select: { id: true },
    });
    for (const entry of open) {
      await this.api.manager.post(`/waste/entries/${entry.id}/review`, { action: 'ACKNOWLEDGE' });
    }
    // A reset puts them back to awaiting review.
    this.timeline.ledger?.acknowledged(open.map((entry) => entry.id));
    return open.length;
  }

  private async uploadWaste(entry: Record<string, unknown>): Promise<LoggedWaste> {
    const logged = await this.api.kitchen.upload<LoggedWaste>('/waste/entries', () => {
      const form = new FormData();
      form.append('entry', JSON.stringify(entry));
      form.append('photo', new Blob([PHOTO], { type: 'image/jpeg' }), 'waste.jpg');
      return form;
    });
    this.stats.waste += 1;
    return logged;
  }
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError)
    return `${error.method} ${error.path} → ${error.status} ${JSON.stringify(error.body)}`;
  return error instanceof Error ? (error.stack ?? error.message) : String(error);
}
