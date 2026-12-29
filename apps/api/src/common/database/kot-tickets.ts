import { type KotDestination, Prisma } from '@rms/db';

type DatabaseClient = Prisma.TransactionClient;

export type KotGroup = {
  destination: KotDestination;
  items: {
    orderItemId: string;
    quantity: number;
    componentMenuItemId?: string | null;
    nameSnapshot?: string | null;
    instructionsSnapshot?: string | null;
    /** Served 1st, 2nd or 3rd (REST-182). */
    servingGroup: number;
  }[];
};

/**
 * Which serving group is started once `groups` are sent (REST-182). With nothing sent earlier left
 * to serve, the new send starts its own lowest group; otherwise the captain's current group stands.
 */
async function startedGroup(
  tx: DatabaseClient,
  restaurantId: string,
  orderId: string,
  groups: readonly KotGroup[],
): Promise<number> {
  const order = await tx.order.findFirstOrThrow({
    where: { id: orderId, restaurantId },
    select: { servingGroup: true },
  });
  const sentEarlier = await tx.kotItem.findMany({
    where: { kot: { orderId, restaurantId, voidedAt: null, status: { not: 'COMPLETED' } } },
    select: { quantity: true, voidedQuantity: true, servedQuantity: true },
  });
  if (sentEarlier.some((item) => item.servedQuantity < item.quantity - item.voidedQuantity)) {
    return order.servingGroup;
  }
  const lowest = Math.min(
    ...groups.flatMap(({ items }) => items.map(({ servingGroup }) => servingGroup)),
  );
  if (lowest !== order.servingGroup) {
    await tx.order.update({
      where: { id: orderId, restaurantId },
      data: { servingGroup: lowest },
    });
  }
  return lowest;
}

/**
 * Creates one KOT per destination group with the next restaurant-wide `KOT-000123` numbers.
 * Serializes the human-readable sequence on the restaurant row (no counter table); the
 * `(restaurant_id, kot_number)` unique constraint remains the backstop. Call inside a transaction that
 * holds the order's row lock. Dishes in a later serving group wait for the captain (`calledAt` null).
 */
export async function createKotTickets<TSelect extends Prisma.KotSelect>(
  tx: DatabaseClient,
  input: {
    restaurantId: string;
    orderId: string;
    createdByUserId: string;
    groups: readonly KotGroup[];
    select: TSelect;
    /** QR tickets carry their round and approver ("QR · approved by …"). */
    qr?: { roundId: string; approvedByUserId: string };
  },
): Promise<Prisma.KotGetPayload<{ select: TSelect }>[]> {
  const { restaurantId, orderId, createdByUserId, groups, select, qr } = input;
  await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${restaurantId}::uuid FOR UPDATE`;
  const rows = await tx.$queryRaw<{ currentNumber: bigint }[]>`
    SELECT COALESCE(MAX(SUBSTRING(kot_number FROM 5)::bigint), 0) AS "currentNumber"
    FROM kots
    WHERE restaurant_id = ${restaurantId}::uuid
      AND kot_number ~ '^KOT-[0-9]+$'
  `;
  const firstNumber = Number(rows[0]?.currentNumber ?? 0n) + 1;
  const autoPrinters = await tx.thermalPrinter.findMany({
    where: {
      restaurantId,
      destination: { in: groups.map(({ destination }) => destination) },
      autoPrint: true,
    },
    select: { destination: true },
  });
  const autoDestinations = new Set(autoPrinters.map(({ destination }) => destination));
  const started = await startedGroup(tx, restaurantId, orderId, groups);
  const sentAt = new Date();
  const status = 'PENDING';
  return Promise.all(
    groups.map((group, index) => {
      return tx.kot.create({
        data: {
          restaurantId,
          orderId,
          createdByUserId,
          kotNumber: `KOT-${String(firstNumber + index).padStart(6, '0')}`,
          destination: group.destination,
          status,
          printStatus: autoDestinations.has(group.destination) ? 'QUEUED' : null,
          createdAt: sentAt,
          ...(qr && {
            source: 'QR' as const,
            qrRoundId: qr.roundId,
            approvedByUserId: qr.approvedByUserId,
          }),
          items: {
            create: group.items.map((item) => ({
              ...item,
              status,
              calledAt: item.servingGroup <= started ? sentAt : null,
            })),
          },
          preparationEvents: {
            create: {
              restaurantId,
              recordedByUserId: createdByUserId,
              action: 'SENT',
              status,
              version: 0,
              isPriority: false,
              createdAt: sentAt,
            },
          },
        },
        select,
      }) as unknown as Promise<Prisma.KotGetPayload<{ select: TSelect }>>;
    }),
  );
}

/** Splits lines into Kitchen (FOOD) and Bar (BAR) groups, dropping empty groups. */
export function groupByDestination(
  lines: readonly {
    orderItemId: string;
    quantity: number;
    itemType: 'FOOD' | 'BAR';
    servingGroup: number;
  }[],
): KotGroup[] {
  const kitchen = lines.filter((line) => line.itemType === 'FOOD');
  const bar = lines.filter((line) => line.itemType === 'BAR');
  const strip = (items: typeof lines): KotGroup['items'] =>
    items.map(({ orderItemId, quantity, servingGroup }) => ({
      orderItemId,
      quantity,
      servingGroup,
    }));
  return [
    ...(kitchen.length ? [{ destination: 'KITCHEN' as const, items: strip(kitchen) }] : []),
    ...(bar.length ? [{ destination: 'BAR' as const, items: strip(bar) }] : []),
  ];
}
