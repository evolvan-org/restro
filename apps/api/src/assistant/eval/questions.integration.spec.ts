import { assistantToolOutputSchema } from '@rms/api-contract';

import { PrismaService } from '../../common/database/prisma.service';
import { type SeededRestaurant, seedRestaurant } from '../testing/assistant-seed';
import { AssistantToolsRepository } from '../tools/assistant-tools.repository';
import { ASSISTANT_TOOLS } from '../tools/index';
import type { ToolContext } from '../tools/shared';
import { EVAL_QUESTIONS, EVAL_TODAY } from './questions';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

const ist = (local: string): Date => new Date(`${local}+05:30`);

/** One small month of everything the question set asks about (see the numbers in questions.ts). */
async function seedQuestionData(prisma: PrismaService, seed: SeededRestaurant): Promise<void> {
  // November: T1 Dal 2×250; T2 Paneer 3×300 + Naan 4×50.
  const nov5 = await seed.paidOrder({
    tableIndex: 0,
    paidAt: ist('2026-11-05T13:00:00'),
    guestCount: 2,
    lines: [{ dish: 'Dal Makhani', quantity: 2, price: 250 }],
  });
  const nov20 = await seed.paidOrder({
    tableIndex: 1,
    paidAt: ist('2026-11-20T20:30:00'),
    guestCount: 4,
    lines: [
      { dish: 'Paneer Tikka', quantity: 3, price: 300 },
      { dish: 'Butter Naan', quantity: 4, price: 50 },
    ],
  });
  // November voids: Dal wasted (250), Paneer unexplained (300), Naan twice before cooking.
  await seed.voidItem({
    orderId: nov5.orderId,
    orderItemId: nov5.orderItemIds[0]!,
    voidedAt: ist('2026-11-05T13:10:00'),
    resolution: 'LOGGED_AS_WASTE',
  });
  await seed.voidItem({
    orderId: nov20.orderId,
    orderItemId: nov20.orderItemIds[0]!,
    voidedAt: ist('2026-11-20T20:40:00'),
    resolution: 'PENDING_RESOLUTION',
  });
  for (const minute of ['41', '42']) {
    await seed.voidItem({
      orderId: nov20.orderId,
      orderItemId: nov20.orderItemIds[1]!,
      voidedAt: ist(`2026-11-20T20:${minute}:00`),
      kotStatus: 'PENDING',
      resolution: 'NOT_REQUIRED',
    });
  }
  // December: T1 Dal 1×250 + Naan 2×50 = 350; T2 Paneer 2×300 − 100 discount = 500.
  await seed.paidOrder({
    tableIndex: 0,
    paidAt: ist('2026-12-03T13:00:00'),
    lines: [
      { dish: 'Dal Makhani', quantity: 1, price: 250 },
      { dish: 'Butter Naan', quantity: 2, price: 50 },
    ],
  });
  await seed.paidOrder({
    tableIndex: 1,
    paidAt: ist('2026-12-10T21:00:00'),
    discount: 100,
    lines: [{ dish: 'Paneer Tikka', quantity: 2, price: 300 }],
  });
  // Waste: 300 this week (Milk 200, Rice 100), Milk 250 this month.
  await seed.waste({ item: 'Milk', cost: 50, localDay: '2026-12-02' });
  await seed.waste({ item: 'Milk', cost: 200, localDay: '2026-12-08' });
  await seed.waste({ item: 'Rice', cost: 100, localDay: '2026-12-10' });
  // Reservations: one made last Christmas; this month 6 covers, one no-show of two due.
  await seed.reservation({
    createdAt: ist('2025-12-25T11:00:00'),
    reservationAt: ist('2026-01-02T20:00:00'),
  });
  await seed.reservation({
    createdAt: ist('2026-12-01T10:00:00'),
    reservationAt: ist('2026-12-03T20:00:00'),
    partySize: 4,
    status: 'COMPLETED',
  });
  await seed.reservation({
    createdAt: ist('2026-12-02T10:00:00'),
    reservationAt: ist('2026-12-05T20:00:00'),
    partySize: 2,
    status: 'NO_SHOW',
  });
  // Stock: onion low (value 1000), rice fine (value 600).
  const restaurantId = seed.actor.restaurantId;
  await prisma.stockItem.createMany({
    data: [
      {
        restaurantId,
        name: 'Onion',
        baseUnit: 'G',
        currentStock: 2000,
        reorderLevel: 5000,
        averageUnitCost: 0.5,
      },
      {
        restaurantId,
        name: 'Rice',
        baseUnit: 'G',
        currentStock: 3000,
        reorderLevel: 1000,
        averageUnitCost: 0.2,
      },
    ],
  });
}

/** `expect` holds the first groups only; the rest must match as given. */
function checkSummary(summary: Record<string, unknown>, expected: Record<string, unknown>): void {
  const { groups, ...rest } = expected;
  expect(summary).toMatchObject(rest);
  if (Array.isArray(groups)) {
    const actual = (summary.groups as unknown[] | undefined) ?? [];
    expect(actual.slice(0, groups.length)).toMatchObject(groups);
  }
}

describeWithPostgres('Chotu question test set on seeded data', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  let seed: SeededRestaurant;
  let ctx: ToolContext;

  beforeAll(async () => {
    seed = await seedRestaurant(prisma, { name: 'Eval' });
    await seedQuestionData(prisma, seed);
    ctx = {
      actor: seed.actor,
      timezone: 'Asia/Kolkata',
      today: EVAL_TODAY,
      repo: new AssistantToolsRepository(prisma),
    };
  });

  afterAll(async () => {
    await seed?.cleanup();
    await prisma.$disconnect();
  });

  const runnable = EVAL_QUESTIONS.filter((q) => q.tool !== 'none' && !q.liveOnly);

  it.each(runnable.map((q) => [q.question, q] as const))('%s', async (_question, q) => {
    const tool = ASSISTANT_TOOLS.find((def) => def.name === q.tool);
    expect(tool).toBeDefined();
    const result = await tool!.execute(ctx, tool!.inputSchema.parse(q.input));
    expect(assistantToolOutputSchema.safeParse(result).success).toBe(true);
    expect(result.summary).not.toHaveProperty('error');
    expect(result.cards.length).toBeGreaterThan(0);
    if (q.expect) checkSummary(result.summary, q.expect);
  });
});
