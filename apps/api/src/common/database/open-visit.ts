import type { OpenQrVisit } from '@rms/api-contract';
import type { Prisma } from '@rms/db';

/**
 * A table's open visit: who is already ordering there before (or without) a party being seated.
 * Every function here expects the caller to hold the table's row lock (`lockTables`), so the visit
 * can't be claimed or closed between reading and claiming it.
 */

/** The open visit a walk-in or booking was meant to attach to closed or got claimed first. */
export class OpenVisitChangedError extends Error {
  constructor() {
    super('The open order at this table changed. Refresh and try again.');
  }
}

export type OpenVisit = {
  order: { id: string; reservationId: string | null } | null;
  /** The table's open QR visit, with the phones that joined it. */
  qrSession: {
    id: string;
    reservationId: string | null;
    guests: { displayName: string; phoneNumber: string }[];
  } | null;
  hasSeatedParty: boolean;
};

/** What a party claims: the guests already at the table's QR visit and/or its open order. */
export type VisitAttachment = { orderId: string | null; qrSessionId: string | null };

export type UnclaimedVisit = {
  attach: VisitAttachment;
  /** "Asha (98…) is" / "Asha (98…) and 2 others are": the start of the prompt message. */
  who: string;
  /** What the client must send back in `attachToOpenOrder` to confirm it's the same party. */
  openVisit: OpenQrVisit;
};

/** The table's open order, its QR visit and whether a party is SEATED there. Table must be locked. */
export async function findOpenVisit(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  tableId: string,
): Promise<OpenVisit> {
  const [order, qrSession, seated] = await Promise.all([
    tx.order.findFirst({
      where: { restaurantId, tableId, status: { in: ['OPEN', 'SUBMITTED'] } },
      select: { id: true, reservationId: true },
      orderBy: [{ openedAt: 'asc' }, { id: 'asc' }],
    }),
    tx.qrSession.findFirst({
      where: { restaurantId, tableId, status: 'OPEN' },
      select: {
        id: true,
        reservationId: true,
        guests: {
          select: { displayName: true, guest: { select: { phoneNumber: true } } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    }),
    tx.reservation.findFirst({
      where: { restaurantId, tableId, status: 'SEATED' },
      select: { id: true },
    }),
  ]);
  return {
    order,
    qrSession: qrSession && {
      id: qrSession.id,
      reservationId: qrSession.reservationId,
      guests: qrSession.guests.map((guest) => ({
        displayName: guest.displayName,
        phoneNumber: guest.guest.phoneNumber,
      })),
    },
    hasSeatedParty: seated !== null,
  };
}

/**
 * The table's visit that no party has claimed yet: an open order with no party, or a QR visit
 * with phones and no party. Null when a party is already seated there or nobody is ordering.
 */
export function unclaimedVisit(visit: OpenVisit): UnclaimedVisit | null {
  if (visit.hasSeatedParty) return null;
  if (visit.order?.reservationId) return null;
  const session = visit.qrSession && !visit.qrSession.reservationId ? visit.qrSession : null;
  if (!visit.order && !session?.guests.length) return null;
  const attach = { orderId: visit.order?.id ?? null, qrSessionId: session?.id ?? null };
  let openVisit: OpenQrVisit;
  if (attach.qrSessionId) openVisit = { kind: 'qr-session', id: attach.qrSessionId };
  else if (attach.orderId) openVisit = { kind: 'order', id: attach.orderId };
  else return null;
  return { attach, who: describeGuests(session?.guests ?? []), openVisit };
}

export function describeGuests(guests: { displayName: string; phoneNumber: string }[]): string {
  const [first, second] = guests;
  if (!first) return 'Guests are';
  const named = (guest: { displayName: string; phoneNumber: string }): string =>
    `${guest.displayName} (${guest.phoneNumber})`;
  if (guests.length === 1) return `${named(first)} is`;
  if (guests.length === 2 && second) return `${named(first)} and ${named(second)} are`;
  return `${named(first)} and ${guests.length - 1} others are`;
}

/**
 * Links the claimed QR session and/or open order to `reservationId`. Throws
 * `OpenVisitChangedError` when either was claimed or closed meanwhile. Caller holds the table lock;
 * the order lock is taken here (table → order).
 */
export async function claimOpenVisit(
  tx: Prisma.TransactionClient,
  params: { restaurantId: string; tableId: string; reservationId: string; attach: VisitAttachment },
): Promise<void> {
  const { restaurantId, tableId, reservationId, attach } = params;
  if (attach.qrSessionId) {
    const { count } = await tx.qrSession.updateMany({
      where: { id: attach.qrSessionId, restaurantId, tableId, status: 'OPEN', reservationId: null },
      data: { reservationId },
    });
    if (count === 0) throw new OpenVisitChangedError();
  }
  if (attach.orderId) {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${attach.orderId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
    const { count } = await tx.order.updateMany({
      where: {
        id: attach.orderId,
        restaurantId,
        tableId,
        reservationId: null,
        status: { in: ['OPEN', 'SUBMITTED'] },
      },
      data: { reservationId },
    });
    if (count === 0) throw new OpenVisitChangedError();
  }
}
