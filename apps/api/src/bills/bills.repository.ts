import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  BillCancellationReasonsResponse,
  BillListQuery,
  BillTimeline,
  BillTimelineQuery,
  BillTotalsQuery,
  SeatedParty,
} from '@rms/api-contract';
import { type BillEventKind, Prisma, type ReservationStatus } from '@rms/db';
import { businessDateFor, resolveDateRangePreset } from '@rms/shared';

import { type RoleAccess, roleAccessSelect } from '../common/auth/role-access';
import {
  assertBusinessDayOpen,
  resolveBusinessDate,
  toDateOnly,
} from '../common/database/business-day';
import {
  lockOrderLifecycle,
  lockRestaurantPayments,
  retryOnOrderLifecycleChange,
} from '../common/database/order-lifecycle';
import { PrismaService } from '../common/database/prisma.service';
import { lockSeatedParties } from '../common/database/seated-party';
import {
  releaseMergedTables,
  updateTableStatusIfCurrent,
} from '../common/database/table-lifecycle';

const restaurantSelect = {
  name: true,
  address: true,
  gstNumber: true,
  defaultGstRate: true,
  liquorVatRate: true,
  serviceChargeEnabled: true,
  serviceChargePercent: true,
  maxDiscountPercent: true,
  currency: true,
  timezone: true,
} satisfies Prisma.RestaurantSelect;
const orderSelect = {
  id: true,
  status: true,
  reservationId: true,
  table: {
    select: {
      id: true,
      tableNumber: true,
      mergedTables: { select: { tableNumber: true }, orderBy: { tableNumber: 'asc' as const } },
    },
  },
  items: {
    where: { status: 'ACTIVE' as const },
    select: {
      id: true,
      quantity: true,
      voidedQuantity: true,
      chargedVoidQuantity: true,
      compedQuantity: true,
      taxClassSnapshot: true,
      sentQuantity: true,
      nameSnapshot: true,
      kotItems: { select: { quantity: true } },
      unitPrice: true,
      variantName: true,
      menuItem: { select: { name: true, category: { select: { taxClass: true } } } },
    },
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  },
  kots: { where: { voidedAt: null }, select: { status: true } },
} satisfies Prisma.OrderSelect;
/**
 * A root's current split children. An unsplit cancels the guest bills but leaves them pointing at
 * the root (nulling `parent_bill_id` would make them roots and break `bills_one_root_per_order`),
 * so every read of a root's children skips the cancelled ones; otherwise a re-split order would
 * count the old guests and never complete.
 */
export const LIVE_SPLIT_CHILDREN = {
  status: { not: 'CANCELLED' as const },
} satisfies Prisma.BillWhereInput;
/** COMPLETED payments only: what the bill's balance is worked out from. */
const appliedPaymentSelect = {
  amount: true,
  tipAmount: true,
} satisfies Prisma.PaymentSelect;
const billInclude = {
  restaurant: { select: restaurantSelect },
  order: { select: orderSelect },
  /** The root of a split child; its subtotal is the order's subtotal (REST-132). */
  parent: { select: { subtotal: true } },
  payments: {
    where: { status: 'COMPLETED' as const },
    select: { ...appliedPaymentSelect, paymentMethod: true, referenceNumber: true, paidAt: true },
    orderBy: [{ paidAt: 'asc' as const }, { id: 'asc' as const }],
  },
  children: {
    where: LIVE_SPLIT_CHILDREN,
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
    select: {
      id: true,
      billNumber: true,
      splitLabel: true,
      status: true,
      totalAmount: true,
      payments: { where: { status: 'COMPLETED' as const }, select: appliedPaymentSelect },
    },
  },
} satisfies Prisma.BillInclude;
const invoiceInclude = {
  ...billInclude,
  payments: {
    where: { status: 'COMPLETED' as const },
    select: {
      paymentMethod: true,
      amount: true,
      tipAmount: true,
      tenders: true,
      tipBreakdown: true,
      referenceNumber: true,
      paidAt: true,
    },
    orderBy: [{ paidAt: 'asc' as const }, { id: 'asc' as const }],
  },
} satisfies Prisma.BillInclude;

export type BillRecord = Prisma.BillGetPayload<{ include: typeof billInclude }>;
type InvoiceRecord = Prisma.BillGetPayload<{ include: typeof invoiceInclude }>;
type OrderRecord = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;
type RestaurantRecord = Prisma.RestaurantGetPayload<{ select: typeof restaurantSelect }>;
type BillAmounts = Pick<
  Prisma.BillUncheckedCreateInput,
  | 'subtotal'
  | 'compAmount'
  | 'discountAmount'
  | 'gstRate'
  | 'gstTaxableAmount'
  | 'gstAmount'
  | 'vatRate'
  | 'vatTaxableAmount'
  | 'vatAmount'
  | 'serviceChargeRate'
  | 'serviceChargeAmount'
  | 'serviceChargeRemoved'
  | 'discountApprovedById'
  | 'totalAmount'
>;
type NewBill = BillAmounts &
  Pick<
    Prisma.BillUncheckedCreateInput,
    'generatedByUserId' | 'generatedAt' | 'billNumber' | 'businessDate'
  >;
/** A split child: a new bill under the root, with its own claim when split by item. */
export type NewChildBill = NewBill & {
  splitLabel: string;
  claimedItems?: Prisma.InputJsonValue;
};
type BillChanges = Partial<BillAmounts> &
  Pick<Prisma.BillUpdateInput, 'status' | 'cancellationReason' | 'paidAt'> & {
    businessDate?: Date;
  };

export type PaymentRecord = Prisma.PaymentGetPayload<object>;
export type NewPayment = Pick<
  Prisma.PaymentUncheckedCreateInput,
  | 'paymentMethod'
  | 'amount'
  | 'tipAmount'
  | 'tenders'
  | 'tipBreakdown'
  | 'referenceNumber'
  | 'recordedByUserId'
  | 'status'
  | 'paidAt'
  | 'businessDate'
  | 'idempotencyKey'
  | 'failureReason'
>;

/** An inclusive range of business dates (REST-131). */
export type ResolvedLocalRange = {
  from: string;
  to: string;
  timezone: string;
  currency: string;
};

/** One table's aggregated bills for a range. Money is a 2-decimal string. */
export type TableTotalsRow = {
  tableId: string;
  tableNumber: string;
  capacity: number;
  isActive: boolean;
  sectionId: string;
  sectionName: string;
  sectionSortOrder: number;
  paidTotal: string;
  paidCount: number;
  pendingTotal: string;
  pendingCount: number;
  cancelledCount: number;
};

/** Raised when the database rejects a payment whose idempotency key was already recorded. */
export class PaymentConflictError extends Error {
  constructor() {
    super('This payment was already recorded');
  }
}

const paidShareSelect = {
  id: true,
  paymentMethod: true,
  paidAmount: true,
  tipAmount: true,
  tipRecipient: { select: { id: true, name: true } },
  referenceNumber: true,
  recordedByUserId: true,
  paidAt: true,
} satisfies Prisma.QrBillShareSelect;
type PaidShare = Prisma.QrBillShareGetPayload<{ select: typeof paidShareSelect }>;

export type LockedBillingContext = {
  paidQrShares: (sessionId?: string) => Promise<PaidShare[]>;
  createPayment: (data: NewPayment) => Promise<PaymentRecord>;
  completeOrder: (
    expectedOrderStatus: OrderRecord['status'],
    completedAt: Date,
  ) => Promise<boolean>;
  completeReservation: (reservationId: string, expectedStatus: ReservationStatus) => Promise<void>;
  /** Defaults to the order's (primary) table. */
  getTableStatus: (tableId?: string) => Promise<{ id: string; code: string } | null>;
  updateTableStatus: (
    expectedStatusId: string,
    targetStatusCode: string,
    tableId?: string,
  ) => Promise<boolean>;
  /** Dissolves the order table's merged group (REST-117); returns the tables that were linked. */
  releaseMergedTables: () => Promise<string[]>;
  withTableStatusSavepoint: (change: () => Promise<void>) => Promise<{ error: unknown } | null>;
  /** Ends this party's QR visits on the order's table (bill paid). Returns their ids. */
  closeQrSessions: (closedAt: Date) => Promise<string[]>;
  /** Whether a party is still SEATED at the order's table (e.g. another party's visit). */
  hasSeatedParty: () => Promise<boolean>;
  order: OrderRecord | null;
  bill: BillRecord | null;
  restaurant: () => Promise<RestaurantRecord>;
  nextNumber: (year: number) => Promise<string>;
  /** The business day `at` belongs to (REST-131), never on or before the latest closed day. */
  resolveBusinessDate: (at: Date) => Promise<Date>;
  /** Throws 409 `BUSINESS_DAY_CLOSED` when `date` is a closed business day. */
  assertDayOpen: (date: Date) => Promise<void>;
  create: (data: NewBill) => Promise<BillRecord>;
  /** Updates the locked bill: the root, or the child the request was made for. */
  update: (data: BillChanges) => Promise<BillRecord>;
  /** Updates the root of the locked order, whichever bill was locked (REST-132). */
  updateRoot: (data: BillChanges) => Promise<BillRecord>;
  /**
   * The root's current split children (cancelled ones excluded), read under the order lock. Empty
   * when the bill is not split.
   */
  children: () => Promise<{ id: string; status: BillRecord['status'] }[]>;
  /** Creates the split children under the root, in order, and returns them. */
  createChildren: (rows: NewChildBill[]) => Promise<BillRecord[]>;
  /** Cancels every split child. The caller has already checked that none has a payment. */
  cancelChildren: (reason: string) => Promise<number>;
  /** Appends to the bill's history (REST-94); `billId` defaults to the locked bill. */
  addEvent: (event: {
    kind: BillEventKind;
    actorId: string;
    /** Manager who approved a big discount or a comp (REST-133). */
    approvedById?: string | null;
    reason?: string | null;
    data?: Record<string, string | number | null>;
    billId?: string;
  }) => Promise<void>;
  /** Sets how many billed units of an active line on the locked order are free (REST-133). */
  setCompedQuantity: (orderItemId: string, quantity: number) => Promise<void>;
};

/** A possible approver for a big discount or comp (REST-133). */
export type ApproverRecord = {
  id: string;
  approvalPinHash: string | null;
  role: RoleAccess;
};

@Injectable()
export class BillsRepository {
  constructor(private readonly prisma: PrismaService) {}

  cancellationReasons(restaurantId: string): Promise<BillCancellationReasonsResponse> {
    return this.prisma.billCancellationReason.findMany({
      where: { restaurantId, isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });
  }

  /**
   * Locks the order (and its bill) and runs `run` against it. With `outer`, runs inside that
   * transaction instead of opening one, so a caller can commit its own writes together with the
   * billing change (e.g. the last QR share payment and the bill settlement). The caller must already
   * hold the payments lock and must not hold row locks the lifecycle order takes later.
   */
  withLockedOrder<T>(
    restaurantId: string,
    target: { orderId: string } | { billId: string },
    run: (context: LockedBillingContext) => Promise<T>,
    settlement = false,
    outer?: Prisma.TransactionClient,
  ): Promise<T> {
    if (outer) return this.runLocked(outer, restaurantId, target, run, settlement);
    return this.prisma.$transaction(
      (tx) => this.runLocked(tx, restaurantId, target, run, settlement),
      { timeout: 15_000 },
    );
  }

  /**
   * Makes sure a bill's order says which seated party it belongs to before payment, so paying it
   * completes that party's visit. Does nothing when the order is already linked or nobody is
   * seated at its table (a QR-only visit). Otherwise `choose` picks the party: `recovered` is the
   * party the order's own QR visit is explicitly linked to (never inferred from the table), or
   * null. Its answer is saved on the order and its unlinked QR visits; null leaves them as they
   * are. Lock order: seated parties → table → order, like every other opening path.
   */
  linkOrderParty(
    restaurantId: string,
    target: { orderId: string } | { billId: string },
    choose: (state: {
      seatedIds: string[];
      recovered: string | null;
      seatedParties: () => Promise<SeatedParty[]>;
    }) => Promise<string | null> | string | null,
  ): Promise<void> {
    return retryOnOrderLifecycleChange(() =>
      this.prisma.$transaction(async (tx) => {
        const order = await tx.order.findFirst({
          where:
            'orderId' in target
              ? { id: target.orderId, restaurantId }
              : { restaurantId, bills: { some: { id: target.billId } } },
          select: { id: true, tableId: true, reservationId: true },
        });
        if (!order || order.reservationId) return;
        const seated = await lockSeatedParties(tx, restaurantId, order.tableId);
        const locked = await lockOrderLifecycle(tx, restaurantId, order.id);
        if (!locked || locked.reservationId) return;
        const seatedIds = await seated.resolve();
        if (seatedIds.length === 0) return;

        const claimed = await tx.qrSession.findMany({
          where: { restaurantId, orderId: order.id, reservationId: { in: seatedIds } },
          select: { reservationId: true },
          distinct: ['reservationId'],
        });
        const [only] = claimed;
        const partyId = await choose({
          seatedIds,
          recovered: claimed.length === 1 && only?.reservationId ? only.reservationId : null,
          seatedParties: async () =>
            (
              await tx.reservation.findMany({
                where: { id: { in: seatedIds }, restaurantId },
                select: {
                  id: true,
                  partySize: true,
                  guest: { select: { guestName: true, phoneNumber: true } },
                },
                orderBy: { id: 'asc' },
              })
            ).map((party) => ({
              reservationId: party.id,
              guestName: party.guest.guestName,
              phoneNumber: party.guest.phoneNumber,
              partySize: party.partySize,
            })),
        });
        if (!partyId) return;
        if (!seatedIds.includes(partyId)) throw new Error('Chosen party is not seated here');
        await tx.order.updateMany({
          where: { id: order.id, restaurantId, reservationId: null },
          data: { reservationId: partyId },
        });
        await tx.qrSession.updateMany({
          where: { restaurantId, orderId: order.id, reservationId: null },
          data: { reservationId: partyId },
        });
      }),
    );
  }

  private async runLocked<T>(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    target: { orderId: string } | { billId: string },
    run: (context: LockedBillingContext) => Promise<T>,
    settlement: boolean,
  ): Promise<T> {
    if (settlement) await lockRestaurantPayments(tx, restaurantId);
    const candidate =
      'orderId' in target
        ? target.orderId
        : (
            await tx.bill.findFirst({
              where: { id: target.billId, restaurantId },
              select: { orderId: true },
            })
          )?.orderId;
    const lockedOrder = candidate ? await lockOrderLifecycle(tx, restaurantId, candidate) : null;
    const orderId = lockedOrder?.id;
    if (orderId)
      await tx.$queryRaw`SELECT id FROM bills WHERE order_id = ${orderId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
    const order = orderId
      ? await tx.order.findFirst({ where: { id: orderId, restaurantId }, select: orderSelect })
      : null;
    // A bill-id target loads that exact bill (a split child or a root); an order target loads the
    // root. Children share the order, so `findFirst` by order alone would pick any of them.
    const bill = orderId
      ? await tx.bill.findFirst({
          where:
            'billId' in target
              ? { id: target.billId, orderId, restaurantId }
              : { orderId, restaurantId, parentBillId: null },
          include: billInclude,
        })
      : null;
    const rootId = bill ? (bill.parentBillId ?? bill.id) : null;
    return run({
      order,
      bill,
      restaurant: async () => {
        await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${restaurantId}::uuid FOR UPDATE`;
        return tx.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
          select: restaurantSelect,
        });
      },
      nextNumber: async (year) => {
        const prefix = `INV-${year}-`;
        const pattern = `^INV-${year}-[0-9]+$`;
        const numbers = await tx.$queryRaw<
          { next: string }[]
        >`SELECT (COALESCE(MAX(SUBSTRING(bill_number FROM ${prefix.length + 1}::integer)::numeric), 0) + 1)::text AS next FROM bills WHERE restaurant_id = ${restaurantId}::uuid AND bill_number ~ ${pattern}`;
        return `${prefix}${(numbers[0]?.next ?? '1').padStart(6, '0')}`;
      },
      resolveBusinessDate: async (at) =>
        toDateOnly(await resolveBusinessDate(tx, restaurantId, at)),
      assertDayOpen: (date) => assertBusinessDayOpen(tx, restaurantId, date),
      create: (data) =>
        tx.bill.create({
          data: { ...data, restaurantId, orderId: orderId!, status: 'OPEN' },
          include: billInclude,
        }),
      paidQrShares: (id) =>
        tx.qrBillShare.findMany({
          where: {
            restaurantId,
            status: 'PAID',
            session: { id, restaurantId, orderId, status: 'OPEN' },
          },
          select: paidShareSelect,
          orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
        }),
      createPayment: async (data) => {
        try {
          return await tx.payment.create({ data: { ...data, billId: bill!.id } });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
            throw new PaymentConflictError();
          throw error;
        }
      },
      completeOrder: async (expectedStatus, completedAt) => {
        const { count } = await tx.order.updateMany({
          where: { id: orderId!, restaurantId, status: expectedStatus },
          data: { status: 'COMPLETED', completedAt },
        });
        return count > 0;
      },
      completeReservation: async (id, expectedStatus) => {
        await tx.reservation.updateMany({
          where: { id, restaurantId, status: expectedStatus },
          data: { status: 'COMPLETED' },
        });
      },
      getTableStatus: async (tableId = lockedOrder!.tableId) => {
        const table = await tx.restaurantTable.findFirst({
          where: {
            id: tableId,
            restaurantId,
            isActive: true,
            currentStatus: { restaurantId },
          },
          select: { currentStatus: { select: { id: true, code: true } } },
        });
        return table?.currentStatus ?? null;
      },
      updateTableStatus: async (expectedStatusId, code, tableId = lockedOrder!.tableId) => {
        const targetStatus = await tx.tableStatus.findFirst({
          where: { restaurantId, code, isActive: true },
          select: { id: true },
        });
        if (!targetStatus) throw new Error(`Active table status ${code} is not configured`);
        return updateTableStatusIfCurrent(
          tx,
          restaurantId,
          tableId,
          expectedStatusId,
          targetStatus.id,
        );
      },
      releaseMergedTables: () => releaseMergedTables(tx, restaurantId, lockedOrder!.tableId),
      hasSeatedParty: async () =>
        (await tx.reservation.findFirst({
          where: { restaurantId, tableId: lockedOrder!.tableId, status: 'SEATED' },
          select: { id: true },
        })) !== null,
      withTableStatusSavepoint: (change) => this.withTableStatusSavepoint(tx, change),
      closeQrSessions: async (closedAt) => {
        // This party's QR visits on the table end with the bill, including guests who only
        // joined while staff took the order (their visit is never linked to it); otherwise the
        // next party would join the same visit and see the previous guests. A visit that may be
        // another party's stays open: one claimed by someone else, one with its own open order,
        // or one with a round still awaiting approval (the captain hasn't decided whose it is).
        // Visits on any table whose order is already paid (this one, or one an earlier
        // settlement left open) end too, so no table stays on "Bill requested" once paid.
        const partyId = lockedOrder!.reservationId;
        const sessions = await tx.qrSession.findMany({
          where: {
            restaurantId,
            status: 'OPEN',
            OR: [
              { orderId: orderId! },
              {
                tableId: lockedOrder!.tableId,
                OR: [
                  ...(partyId ? [{ reservationId: partyId }] : []),
                  {
                    reservationId: null,
                    orderId: null,
                    rounds: { none: { status: 'AWAITING_APPROVAL' } },
                  },
                ],
              },
              { order: { is: { status: 'COMPLETED' } } },
            ],
          },
          select: { id: true },
        });
        if (sessions.length) {
          await tx.qrSession.updateMany({
            where: { id: { in: sessions.map((session) => session.id) } },
            data: { status: 'CLOSED', closedAt },
          });
        }
        return sessions.map((session) => session.id);
      },
      update: (data) =>
        tx.bill.update({ where: { id: bill!.id, restaurantId }, data, include: billInclude }),
      updateRoot: (data) =>
        tx.bill.update({ where: { id: rootId!, restaurantId }, data, include: billInclude }),
      children: () =>
        tx.bill.findMany({
          where: { parentBillId: rootId!, restaurantId, ...LIVE_SPLIT_CHILDREN },
          select: { id: true, status: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
      createChildren: async (rows) => {
        const created: BillRecord[] = [];
        for (const row of rows) {
          created.push(
            await tx.bill.create({
              data: {
                ...row,
                restaurantId,
                orderId: orderId!,
                parentBillId: rootId!,
                status: 'OPEN',
              },
              include: billInclude,
            }),
          );
        }
        return created;
      },
      cancelChildren: async (reason) => {
        const { count } = await tx.bill.updateMany({
          where: { parentBillId: rootId!, restaurantId, status: 'OPEN' },
          data: { status: 'CANCELLED', cancellationReason: reason },
        });
        return count;
      },
      addEvent: async ({ billId, reason, data, ...event }) => {
        await tx.billEvent.create({
          data: {
            ...event,
            restaurantId,
            billId: billId ?? bill!.id,
            reason: reason ?? null,
            data: data ?? {},
          },
        });
      },
      setCompedQuantity: async (orderItemId, quantity) => {
        const { count } = await tx.orderItem.updateMany({
          where: { id: orderItemId, orderId: orderId!, status: 'ACTIVE' },
          data: { compedQuantity: quantity },
        });
        if (count === 0) throw new NotFoundException('Bill line not found');
      },
    });
  }

  /** An active user of this restaurant, by email, with what's needed to check their PIN. */
  findApprover(restaurantId: string, email: string): Promise<ApproverRecord | null> {
    return this.prisma.user.findFirst({
      where: { restaurantId, email, status: 'ACTIVE' },
      select: { id: true, approvalPinHash: true, role: { select: roleAccessSelect } },
    });
  }

  private async withTableStatusSavepoint(
    tx: Prisma.TransactionClient,
    change: () => Promise<void>,
  ): Promise<{ error: unknown } | null> {
    // The table was locked before the savepoint. Rolling back here retains that lock.
    await tx.$executeRaw`SAVEPOINT billing_table_closure`;
    let failure: { error: unknown } | null = null;
    try {
      await change();
    } catch (error) {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT billing_table_closure`;
      failure = { error };
    }
    await tx.$executeRaw`RELEASE SAVEPOINT billing_table_closure`;
    return failure;
  }

  /** By order, this is the root bill; split children are reached by their own id. */
  find(
    restaurantId: string,
    target: { id: string } | { orderId: string },
  ): Promise<BillRecord | null> {
    return this.prisma.$transaction(
      (tx) =>
        tx.bill.findFirst({
          where:
            'orderId' in target
              ? { orderId: target.orderId, restaurantId, parentBillId: null }
              : { id: target.id, restaurantId },
          include: billInclude,
        }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  list(
    restaurantId: string,
    query: BillListQuery,
  ): Promise<{ items: BillRecord[]; total: number }> {
    return this.prisma.$transaction(
      async (tx) => {
        // A SPLIT root is replaced in lists by its children, which are bills in their own right.
        const where: Prisma.BillWhereInput = {
          restaurantId,
          status: query.status ?? { not: 'SPLIT' },
        };
        if (query.tableId) where.order = { tableId: query.tableId };
        if (query.from !== undefined && query.to !== undefined) {
          const range = await this.resolveLocalRange(tx, restaurantId, query.from, query.to);
          // Same dating rule as tableTotals: the bill's business date.
          where.businessDate = { gte: toDateOnly(range.from), lte: toDateOnly(range.to) };
        }
        const total = await tx.bill.count({ where });
        const items = await tx.bill.findMany({
          where,
          include: billInclude,
          orderBy: [{ generatedAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        });
        return { items, total };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /**
   * Per-table PAID and OPEN bill totals for an inclusive local range, given as dates or as a preset
   * resolved against the restaurant-local today. Omitted dates resolve to
   * "All time": the restaurant's first bill (local date) through today. Tables with no bills in
   * the range are included with zero totals; inactive tables only when they have bills (or are
   * requested by id).
   */
  tableTotals(
    restaurantId: string,
    query: BillTotalsQuery,
  ): Promise<{ range: ResolvedLocalRange; rows: TableTotalsRow[] }> {
    return this.prisma.$transaction(
      async (tx) => {
        let { from, to } = query;
        if (query.preset) {
          const { timezone, dayClosingCutoffMinute } = await tx.restaurant.findUniqueOrThrow({
            where: { id: restaurantId },
            select: { timezone: true, dayClosingCutoffMinute: true },
          });
          // "Today" is the current business day, so a preset at 01:10 still shows the evening's sales.
          const resolved = resolveDateRangePreset(
            query.preset,
            businessDateFor(new Date(), timezone, dayClosingCutoffMinute),
          );
          from = resolved?.from;
          to = resolved?.to;
        }
        const range = await this.resolveLocalRange(tx, restaurantId, from, to);
        const tableId = query.tableId ?? null;
        const rows = await tx.$queryRaw<TableTotalsRow[]>`
          WITH bill_totals AS (
            SELECT o.table_id,
              COALESCE(SUM(b.total_amount) FILTER (WHERE b.status = 'PAID'), 0) AS paid_total,
              COUNT(*) FILTER (WHERE b.status = 'PAID')::integer AS paid_count,
              -- Pending is what is still owed: an OPEN bill with partial payments counts its balance.
              COALESCE(SUM(b.total_amount - applied.amount) FILTER (WHERE b.status = 'OPEN'), 0) AS pending_total,
              COUNT(*) FILTER (WHERE b.status = 'OPEN')::integer AS pending_count,
              COUNT(*) FILTER (WHERE b.status = 'CANCELLED')::integer AS cancelled_count
            FROM bills b
            JOIN orders o ON o.id = b.order_id AND o.restaurant_id = b.restaurant_id
            CROSS JOIN LATERAL (
              SELECT COALESCE(SUM(p.amount - p.tip_amount), 0) AS amount
              FROM payments p
              WHERE p.bill_id = b.id AND p.status = 'COMPLETED'
            ) applied
            WHERE b.restaurant_id = ${restaurantId}::uuid
              AND (${tableId}::uuid IS NULL OR o.table_id = ${tableId}::uuid)
              AND b.business_date BETWEEN ${range.from}::date AND ${range.to}::date
            GROUP BY o.table_id
          )
          SELECT t.id AS "tableId",
            t.table_number AS "tableNumber",
            t.is_active AS "isActive",
            t.capacity,
            s.id AS "sectionId",
            s.name AS "sectionName",
            s.sort_order AS "sectionSortOrder",
            COALESCE(bt.paid_total, 0)::decimal(20, 2)::text AS "paidTotal",
            COALESCE(bt.paid_count, 0) AS "paidCount",
            COALESCE(bt.pending_total, 0)::decimal(20, 2)::text AS "pendingTotal",
            COALESCE(bt.pending_count, 0) AS "pendingCount",
            COALESCE(bt.cancelled_count, 0) AS "cancelledCount"
          FROM restaurant_tables t
          JOIN dining_sections s ON s.id = t.section_id
          LEFT JOIN bill_totals bt ON bt.table_id = t.id
          WHERE t.restaurant_id = ${restaurantId}::uuid
            AND (${tableId}::uuid IS NULL OR t.id = ${tableId}::uuid)
            AND (t.is_active OR bt.table_id IS NOT NULL OR ${tableId}::uuid IS NOT NULL)
          ORDER BY s.sort_order, s.name, s.id, length(t.table_number), t.table_number, t.id
        `;
        return { range, rows };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async timeline(
    restaurantId: string,
    { from, to, unit, tableId }: BillTimelineQuery,
  ): Promise<BillTimeline> {
    const rows = await this.prisma.$queryRaw<
      Array<{ currency: string; from: string; to: string; paidTotal: string }>
    >`
      WITH bounds AS (
        SELECT timezone, currency, ${from}::date AS start_day, ${to}::date AS last_day,
          ${unit}::text AS bucket_unit, ('1 ' || ${unit}::text)::interval AS bucket_size
        FROM restaurants WHERE id = ${restaurantId}::uuid
      ), revenue AS (
        SELECT date_trunc(bounds.bucket_unit, b.business_date::timestamp) AS bucket_start,
          SUM(b.total_amount) AS paid_total
        FROM bills b CROSS JOIN bounds
        WHERE b.restaurant_id = ${restaurantId}::uuid AND b.status = 'PAID'
          AND (${tableId ?? null}::uuid IS NULL OR EXISTS (
            SELECT 1 FROM orders o
            WHERE o.id = b.order_id AND o.restaurant_id = b.restaurant_id
              AND o.table_id = ${tableId ?? null}::uuid
          ))
          AND b.business_date BETWEEN bounds.start_day AND bounds.last_day
        GROUP BY 1
      )
      SELECT bounds.currency,
        to_char(GREATEST(buckets.bucket_start::date, bounds.start_day), 'YYYY-MM-DD') AS "from",
        to_char(LEAST((buckets.bucket_start + bounds.bucket_size)::date - 1, bounds.last_day),
          'YYYY-MM-DD') AS "to",
        COALESCE(revenue.paid_total, 0)::decimal(20, 2)::text AS "paidTotal"
      FROM bounds
      CROSS JOIN LATERAL generate_series(
        date_trunc(bounds.bucket_unit, bounds.start_day::timestamp),
        date_trunc(bounds.bucket_unit, bounds.last_day::timestamp),
        bounds.bucket_size
      ) AS buckets(bucket_start)
      LEFT JOIN revenue USING (bucket_start)
      ORDER BY buckets.bucket_start
    `;
    const first = rows[0];
    if (!first) throw new Error('Restaurant not found');
    return {
      unit,
      currency: first.currency,
      buckets: rows.map(({ from, to, paidTotal }) => ({ from, to, paidTotal })),
    };
  }

  /**
   * Resolves an inclusive range of business dates. Missing dates fall back to the first bill's
   * business date and to the current business day.
   */
  private async resolveLocalRange(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    from: string | undefined,
    to: string | undefined,
  ): Promise<ResolvedLocalRange> {
    const [range] = await tx.$queryRaw<ResolvedLocalRange[]>`
      WITH ctx AS (
        SELECT r.timezone, r.currency,
          ((CURRENT_TIMESTAMP AT TIME ZONE r.timezone) - make_interval(mins => r.day_closing_cutoff_minute))::date AS today,
          (
            SELECT MIN(b.business_date)
            FROM bills b
            WHERE b.restaurant_id = r.id
          ) AS first_bill_day
        FROM restaurants r
        WHERE r.id = ${restaurantId}::uuid
      ),
      bounds AS (
        SELECT timezone, currency,
          COALESCE(${from ?? null}::date, LEAST(first_bill_day, today), today) AS first_day,
          COALESCE(${to ?? null}::date, today) AS last_day
        FROM ctx
      )
      SELECT TO_CHAR(first_day, 'YYYY-MM-DD') AS "from",
        TO_CHAR(last_day, 'YYYY-MM-DD') AS "to",
        timezone,
        currency
      FROM bounds
    `;
    if (!range) throw new Error(`Restaurant ${restaurantId} not found`);
    return range;
  }

  invoice(restaurantId: string, id: string): Promise<InvoiceRecord | null> {
    return this.prisma.$transaction(
      (tx) =>
        tx.bill.findFirst({
          where: { id, restaurantId },
          include: invoiceInclude,
        }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** Every payment on a bill, COMPLETED, PENDING and FAILED, newest first (REST-132). */
  listPayments(restaurantId: string, billId: string): Promise<PaymentRecord[]> {
    return this.prisma.payment.findMany({
      where: { billId, bill: { restaurantId } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  /**
   * Every guest phone linked to a bill, for the WhatsApp receipt: the reservation or walk-in
   * guest, the QR guests who paid a share (latest first) and the QR guests who joined (first
   * first).
   */
  async receiptContacts(restaurantId: string, billId: string): Promise<ReceiptContacts | null> {
    const contact = {
      select: { id: true, guestName: true, phoneNumber: true, email: true },
    } as const;
    const bill = await this.prisma.bill.findFirst({
      where: { id: billId, restaurantId },
      select: {
        order: {
          select: {
            reservation: { select: { guest: contact } },
            qrSessions: {
              orderBy: { createdAt: 'asc' },
              select: {
                guests: { orderBy: { createdAt: 'asc' }, select: { guest: contact } },
                shares: {
                  where: { status: 'PAID', guestId: { not: null } },
                  orderBy: { paidAt: 'desc' },
                  select: { guest: { select: { guest: contact } } },
                },
              },
            },
          },
        },
      },
    });
    if (!bill) return null;
    const toContact = (guest: {
      id: string;
      guestName: string;
      phoneNumber: string;
      email: string | null;
    }): ReceiptContact => ({
      name: guest.guestName,
      phone: guest.phoneNumber,
      guestId: guest.id,
      email: guest.email,
    });
    const sessions = bill.order.qrSessions;
    return {
      reservationGuest: bill.order.reservation ? toContact(bill.order.reservation.guest) : null,
      qrPayers: sessions.flatMap((session) =>
        session.shares.flatMap((share) => (share.guest ? [toContact(share.guest.guest)] : [])),
      ),
      qrGuests: sessions.flatMap((session) => session.guests.map((g) => toContact(g.guest))),
    };
  }

  /** Atomically bumps the paid print counter if it still equals `expected`; null on a lost race. */
  async claimPaidPrint(
    restaurantId: string,
    billId: string,
    expected: number,
  ): Promise<number | null> {
    const { count } = await this.prisma.bill.updateMany({
      where: { id: billId, restaurantId, status: 'PAID', paidPrintCount: expected },
      data: { paidPrintCount: { increment: 1 } },
    });
    return count === 1 ? expected + 1 : null;
  }

  /** Appends a history event outside an order lock (prints and receipts, REST-134). */
  async recordEvent(
    restaurantId: string,
    billId: string,
    event: {
      kind: BillEventKind;
      actorId: string;
      approvedById?: string | null;
      data?: Record<string, string | number | null>;
    },
  ): Promise<void> {
    await this.prisma.billEvent.create({
      data: { ...event, restaurantId, billId, data: event.data ?? {} },
    });
  }

  /** Stores the guest's email from the send-receipt dialog (REST-134). */
  async saveGuestEmail(restaurantId: string, guestId: string, email: string): Promise<void> {
    await this.prisma.guest.updateMany({ where: { id: guestId, restaurantId }, data: { email } });
  }
}

export type ReceiptContact = { name: string; phone: string; guestId: string; email: string | null };
export type ReceiptContacts = {
  reservationGuest: ReceiptContact | null;
  qrPayers: ReceiptContact[];
  qrGuests: ReceiptContact[];
};
