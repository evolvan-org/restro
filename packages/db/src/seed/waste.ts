import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type {
  KotDestination,
  Prisma,
  Unit,
  WasteEntryStatus,
  WasteEscalation,
} from '@prisma/client';

import { Decimal, type Tx } from './support';

/*
 * Demo waste log (REST-102): 15 entries over the last three days, each deducting real stock
 * oldest batch first, so the log, the overview, the review inbox and Inventory all agree.
 * Five critical entries are disputed (their ingredients flagged for a recount), three wait for
 * review, two were acknowledged, two are prep trim inside the buffer and three are plain logs.
 * Idempotent: skipped once the restaurant has any waste entry.
 */

/** Seeded users by system role name (OWNER, MANAGER, KITCHEN_STAFF, BAR_STAFF, …). */
type SeedUser = { id: string; role: string };

type Planned = {
  /** Ingredient name, or a dish name for `dish: true`. */
  item: string;
  dish?: boolean;
  /** Base units (g / ml / unit), or portions for a dish. */
  quantity: number;
  reason: string;
  station: KotDestination;
  status: WasteEntryStatus;
  escalation?: WasteEscalation;
  dispute?: { reason: string; note: string };
  /** Days before the seed's "now" (0 = today) and hours before that moment. */
  daysAgo: number;
  hoursAgo: number;
};

const PLAN: readonly Planned[] = [
  // Critical, disputed: over the ₹500 single-entry limit and challenged by the manager.
  {
    item: 'Chicken',
    quantity: 6000,
    reason: 'Expired / spoiled',
    station: 'KITCHEN',
    status: 'DISPUTED',
    escalation: 'SINGLE_ENTRY',
    dispute: {
      reason: 'Quantity looks wrong',
      note: 'Fridge log shows about 3.5 kg left in that batch. Please recount.',
    },
    daysAgo: 2,
    hoursAgo: 3,
  },
  {
    item: 'Whisky',
    quantity: 750,
    reason: 'Spill',
    station: 'BAR',
    status: 'DISPUTED',
    escalation: 'SINGLE_ENTRY',
    dispute: {
      reason: 'Recount needed',
      note: 'A full bottle spilled? The bottle count does not match. Recount the shelf.',
    },
    daysAgo: 2,
    hoursAgo: 1,
  },
  {
    item: 'Paneer',
    quantity: 3000,
    reason: 'Expired / spoiled',
    station: 'KITCHEN',
    status: 'DISPUTED',
    escalation: 'SINGLE_ENTRY',
    dispute: {
      reason: 'Not actually expired',
      note: 'This batch came in two days ago. Check the label before binning.',
    },
    daysAgo: 1,
    hoursAgo: 5,
  },
  {
    item: 'Mutton',
    quantity: 1500,
    reason: 'Dropped / accident',
    station: 'KITCHEN',
    status: 'DISPUTED',
    escalation: 'SINGLE_ENTRY',
    dispute: {
      reason: 'Photo unclear',
      note: 'The photo does not show a dropped tray. Retake next time.',
    },
    daysAgo: 1,
    hoursAgo: 2,
  },
  {
    item: 'Beer',
    quantity: 8,
    reason: 'Dropped / accident',
    station: 'BAR',
    status: 'DISPUTED',
    escalation: 'SINGLE_ENTRY',
    dispute: {
      reason: 'Quantity looks wrong',
      note: 'Eight bottles broken from one crate seems high. Recount the crates.',
    },
    daysAgo: 1,
    hoursAgo: 1,
  },
  // Waiting for review.
  {
    item: 'Vodka',
    quantity: 600,
    reason: 'Spill',
    station: 'BAR',
    status: 'NEEDS_REVIEW',
    escalation: 'SINGLE_ENTRY',
    daysAgo: 0,
    hoursAgo: 3,
  },
  {
    item: 'Fish',
    quantity: 1200,
    reason: 'Expired / spoiled',
    station: 'KITCHEN',
    status: 'NEEDS_REVIEW',
    escalation: 'SINGLE_ENTRY',
    daysAgo: 0,
    hoursAgo: 2,
  },
  {
    item: 'Coffee Beans',
    quantity: 300,
    reason: 'Spill',
    station: 'BAR',
    status: 'NEEDS_REVIEW',
    escalation: 'DAILY_THRESHOLD',
    daysAgo: 0,
    hoursAgo: 1,
  },
  // Acknowledged.
  {
    item: 'Butter',
    quantity: 1100,
    reason: 'Overcooked / burnt',
    station: 'KITCHEN',
    status: 'ACKNOWLEDGED',
    escalation: 'SINGLE_ENTRY',
    daysAgo: 1,
    hoursAgo: 4,
  },
  {
    item: 'Cashew Nuts',
    quantity: 600,
    reason: 'Spill',
    station: 'KITCHEN',
    status: 'ACKNOWLEDGED',
    escalation: 'SINGLE_ENTRY',
    daysAgo: 2,
    hoursAgo: 2,
  },
  // Prep trim inside the recipe buffer.
  {
    item: 'Onion',
    quantity: 800,
    reason: 'Prep trim / peeling',
    station: 'KITCHEN',
    status: 'IN_BUFFER',
    daysAgo: 0,
    hoursAgo: 6,
  },
  {
    item: 'Garlic',
    quantity: 150,
    reason: 'Prep trim / peeling',
    station: 'KITCHEN',
    status: 'IN_BUFFER',
    daysAgo: 0,
    hoursAgo: 5,
  },
  // Plain logs.
  {
    item: 'Rice',
    quantity: 1500,
    reason: 'Overcooked / burnt',
    station: 'KITCHEN',
    status: 'LOGGED',
    daysAgo: 0,
    hoursAgo: 4,
  },
  {
    item: 'FOOD',
    dish: true,
    quantity: 2,
    reason: 'Dropped / accident',
    station: 'KITCHEN',
    status: 'LOGGED',
    daysAgo: 0,
    hoursAgo: 3,
  },
  {
    item: 'BAR',
    dish: true,
    quantity: 1,
    reason: 'Guest return',
    station: 'BAR',
    status: 'LOGGED',
    daysAgo: 0,
    hoursAgo: 2,
  },
];

const UNIT_FACTOR: Record<Unit, number> = { G: 1, KG: 1000, ML: 1, L: 1000, UNIT: 1 };
const HOUR = 60 * 60 * 1000;
const IST_OFFSET = 330 * 60 * 1000;

/** Restaurant-local (Asia/Kolkata) calendar day of an instant, as a DATE value. */
function localDay(at: Date): Date {
  return new Date(`${new Date(at.getTime() + IST_OFFSET).toISOString().slice(0, 10)}T00:00:00Z`);
}

/** Where the API serves waste photos from in development (`WASTE_PHOTO_DIR` or its default). */
function photoRoot(): string {
  return process.env.WASTE_PHOTO_DIR
    ? path.resolve(process.env.WASTE_PHOTO_DIR)
    : path.resolve(__dirname, '../../../../apps/api/data/waste-photos');
}

export type WasteSeedSummary = { entries: number; skipped: boolean; photos: boolean };

export async function seedWasteLog(
  tx: Tx,
  input: { restaurantId: string; users: readonly SeedUser[]; now: Date },
): Promise<WasteSeedSummary> {
  const { restaurantId, users, now } = input;
  if (await tx.wasteEntry.count({ where: { restaurantId } })) {
    return { entries: 0, skipped: true, photos: false };
  }
  const userOf = (role: string): string => {
    const user = users.find((entry) => entry.role === role);
    if (!user) throw new Error(`Waste seed needs a ${role} user`);
    return user.id;
  };
  const kitchen = userOf('KITCHEN_STAFF');
  const bar = userOf('BAR_STAFF');
  const manager = userOf('MANAGER');
  const owner = userOf('OWNER');

  const reasons = new Map(
    (await tx.wasteReason.findMany({ where: { restaurantId } })).map((reason) => [
      reason.name,
      reason,
    ]),
  );
  const items = new Map(
    (await tx.stockItem.findMany({ where: { restaurantId, isActive: true } })).map((item) => [
      item.name,
      item,
    ]),
  );
  const dishes = await tx.menuItem.findMany({
    where: { restaurantId, isActive: true, recipeRequired: true, variants: { none: {} } },
    select: {
      id: true,
      name: true,
      itemType: true,
      recipeItems: {
        select: { quantity: true, unit: true, stockItem: { select: { name: true } } },
      },
    },
    orderBy: { name: 'asc' },
  });

  const photos: { kitchen: Buffer; bar: Buffer } | null = await Promise.all([
    readFile(path.join(__dirname, 'assets/waste-kitchen.jpg')),
    readFile(path.join(__dirname, 'assets/waste-bar.jpg')),
  ])
    .then(([kitchenPhoto, barPhoto]) => ({ kitchen: kitchenPhoto, bar: barPhoto }))
    .catch(() => null);
  let photosWritten = Boolean(photos);

  let created = 0;
  for (const plan of PLAN) {
    const reason = reasons.get(plan.reason);
    if (!reason) continue;
    const at = new Date(now.getTime() - plan.daysAgo * 24 * HOUR - plan.hoursAgo * HOUR);

    // What to deduct: one ingredient, or every recipe line of a dish (all must have stock).
    let itemName = plan.item;
    let menuItemId: string | null = null;
    let stockItemId: string | null = null;
    let needs: { name: string; quantity: Prisma.Decimal }[];
    if (plan.dish) {
      const dish = dishes.find(
        (candidate) =>
          candidate.itemType === plan.item &&
          candidate.recipeItems.length > 0 &&
          candidate.recipeItems.every((line) => {
            const stock = items.get(line.stockItem.name);
            const quantity = new Decimal(line.quantity)
              .mul(UNIT_FACTOR[line.unit])
              .mul(plan.quantity);
            return stock && new Decimal(stock.currentStock).mul('0.5').gte(quantity);
          }),
      );
      if (!dish) continue;
      itemName = dish.name;
      menuItemId = dish.id;
      needs = dish.recipeItems.map((line) => ({
        name: line.stockItem.name,
        quantity: new Decimal(line.quantity)
          .mul(UNIT_FACTOR[line.unit])
          .mul(plan.quantity)
          .toDecimalPlaces(3, Decimal.ROUND_HALF_UP),
      }));
    } else {
      const stock = items.get(plan.item);
      if (!stock?.baseUnit) continue;
      // Never take more than half of what's on hand, so the seed keeps stock positive.
      const quantity = Decimal.min(
        new Decimal(plan.quantity),
        new Decimal(stock.currentStock).mul('0.5').floor(),
      );
      if (quantity.lte(0)) continue;
      stockItemId = stock.id;
      needs = [{ name: stock.name, quantity }];
    }

    const entryId = randomUUID();
    const loggedById = plan.station === 'BAR' ? bar : kitchen;
    const covered = plan.status === 'IN_BUFFER';
    await tx.wasteEntry.create({
      data: {
        id: entryId,
        restaurantId,
        loggedById,
        reasonId: reason.id,
        reasonName: reason.name,
        itemName,
        subject: plan.dish ? 'DISH' : 'INGREDIENT',
        menuItemId,
        stockItemId,
        quantity: plan.dish ? plan.quantity : needs[0]!.quantity,
        // Base units (G / ML / UNIT) are also valid recipe units.
        unit: plan.dish ? null : (items.get(plan.item)!.baseUnit as Unit),
        station: plan.station,
        cost: 0,
        countedCost: 0,
        status: plan.status,
        escalation: plan.escalation ?? null,
        photoMimeType: 'image/jpeg',
        localDay: localDay(at),
        createdAt: at,
        ...((plan.status === 'DISPUTED' || plan.status === 'ACKNOWLEDGED') && {
          reviewedById: manager,
          reviewedAt: new Date(at.getTime() + 40 * 60 * 1000),
          disputeReason: plan.dispute?.reason ?? null,
          reviewNote: plan.dispute?.note ?? null,
        }),
      },
    });

    let total = new Decimal(0);
    for (const need of needs) {
      const stock = items.get(need.name);
      if (!stock) continue;
      const batches = await tx.stockBatch.findMany({
        where: { restaurantId, stockItemId: stock.id, quantityRemaining: { gt: 0 } },
        orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      });
      let remaining = need.quantity;
      let cost = new Decimal(0);
      const batchNumbers: string[] = [];
      for (const lot of batches) {
        if (remaining.lte(0)) break;
        const used = Decimal.min(remaining, lot.quantityRemaining);
        await tx.stockBatch.update({
          where: { id: lot.id },
          data: { quantityRemaining: new Decimal(lot.quantityRemaining).minus(used) },
        });
        await tx.stockMovement.create({
          data: {
            restaurantId,
            stockItemId: stock.id,
            batchId: lot.id,
            actorId: loggedById,
            kind: 'WASTE',
            quantity: used.negated(),
            unitCost: lot.unitCost,
            reason: `Waste · ${reason.name}`,
            wasteEntryId: entryId,
            createdAt: at,
          },
        });
        cost = cost.plus(used.mul(lot.unitCost));
        batchNumbers.push(lot.batchNumber);
        remaining = remaining.minus(used);
      }
      const taken = need.quantity.minus(Decimal.max(remaining, 0));
      const updated = await tx.stockItem.update({
        where: { id: stock.id },
        data: {
          currentStock: new Decimal(stock.currentStock).minus(taken),
          ...(plan.status === 'DISPUTED' && { recountFlaggedAt: at }),
        },
      });
      items.set(stock.name, updated);
      const lineCost = cost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      total = total.plus(lineCost);
      await tx.wasteEntryLine.create({
        data: {
          entryId,
          stockItemId: stock.id,
          quantity: taken,
          cost: lineCost,
          coveredQuantity: covered ? taken : 0,
          coveredCost: covered ? lineCost : 0,
          batchNumbers,
          stockAfter: updated.currentStock,
          createdAt: at,
        },
      });
    }
    await tx.wasteEntry.update({
      where: { id: entryId },
      data: { cost: total, countedCost: covered ? 0 : total },
    });

    // Alerts: reviewers hear about open escalations; the logger hears about reviews.
    const label = `${itemName} · ${reason.name}`;
    if (plan.status === 'NEEDS_REVIEW') {
      await tx.notification.createMany({
        data: [manager, owner].map((recipientUserId) => ({
          restaurantId,
          recipientUserId,
          type: 'WASTE_NEEDS_REVIEW' as const,
          title: 'Waste needs review',
          body:
            plan.escalation === 'DAILY_THRESHOLD'
              ? `${label}. Today's waste is now over the daily limit.`
              : `${label}. ₹${total.toFixed(2)} is over the ₹500 limit.`,
          entity: 'WASTE_ENTRY' as const,
          entityId: entryId,
          createdAt: at,
        })),
      });
    } else if (plan.status === 'DISPUTED' || plan.status === 'ACKNOWLEDGED') {
      await tx.notification.create({
        data: {
          restaurantId,
          recipientUserId: loggedById,
          type: 'WASTE_REVIEWED',
          title: plan.status === 'DISPUTED' ? 'Waste entry disputed' : 'Waste entry acknowledged',
          body:
            plan.status === 'DISPUTED'
              ? `${label}: ${plan.dispute?.reason}.`
              : `${label} was acknowledged by your manager.`,
          entity: 'WASTE_ENTRY',
          entityId: entryId,
          createdAt: new Date(at.getTime() + 40 * 60 * 1000),
        },
      });
    }

    // The proof photo, where the API reads it in development.
    if (photos && photosWritten) {
      try {
        const dir = path.join(photoRoot(), restaurantId);
        await mkdir(dir, { recursive: true });
        await writeFile(
          path.join(dir, `${entryId}.jpg`),
          plan.station === 'BAR' ? photos.bar : photos.kitchen,
        );
      } catch {
        photosWritten = false;
      }
    }
    created += 1;
  }
  return { entries: created, skipped: false, photos: photosWritten };
}
