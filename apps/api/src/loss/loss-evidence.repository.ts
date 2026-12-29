import { Injectable } from '@nestjs/common';
import { stockCountLabel } from '@rms/api-contract';
import { type KotStatus, Prisma } from '@rms/db';

import { LIVE_SPLIT_CHILDREN } from '../bills/bills.repository';
import { PrismaService } from '../common/database/prisma.service';
import { Decimal, ZERO } from '../stock/stock-ledger';
import type {
  CaseEvidence,
  EvidenceBill,
  EvidenceReceipt,
  EvidenceSale,
  EvidenceVoid,
  RecordRef,
} from './engine/detection';
import { type DishUsage, isCookedVoid, usagePerUnit, type VoidOutcomes } from './engine/variance';

const COOKED_STATUSES: KotStatus[] = ['PREPARING', 'READY', 'COMPLETED'];
const BASELINE_MS = 42 * 86_400_000;
const person = { select: { id: true, name: true } } as const;

/**
 * Loads everything the detection checks read for one variance: its window, sales and the voids on
 * those KOT lines, receipts, waste, bills and the restaurant-wide void baseline. Read-only.
 */
@Injectable()
export class LossEvidenceRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Null when the variance has no window (first count) or doesn't exist. */
  async caseEvidence(restaurantId: string, varianceId: string): Promise<CaseEvidence | null> {
    const variance = await this.prisma.lossVariance.findFirst({
      where: { id: varianceId, restaurantId },
      include: {
        stockItem: { select: { id: true, name: true, baseUnit: true } },
        line: { select: { id: true, countedAt: true, count: { select: { number: true } } } },
        previousLine: { select: { id: true, count: { select: { number: true } } } },
        restaurant: {
          select: {
            timezone: true,
            servicePeriods: {
              select: { name: true, startMinute: true, endMinute: true },
              orderBy: { sortOrder: 'asc' },
            },
          },
        },
      },
    });
    if (
      !variance?.windowStart ||
      !variance.previousLine ||
      !variance.opening ||
      !variance.actual ||
      !variance.variance ||
      !variance.stockItem.baseUnit
    ) {
      return null;
    }
    const window = { start: variance.windowStart, end: variance.windowEnd };
    const stockItemId = variance.stockItemId;
    const inWindow = { gt: window.start, lte: window.end };

    const [salesData, receipts, wasteRecords, windowVoids, baselineVoids, recounted] =
      await Promise.all([
        this.sales(restaurantId, stockItemId, inWindow),
        this.receipts(restaurantId, stockItemId, inWindow),
        this.wasteRecords(restaurantId, stockItemId, inWindow),
        this.voidRates(restaurantId, inWindow),
        this.voidRates(restaurantId, {
          gte: new Date(window.start.getTime() - BASELINE_MS),
          lt: window.start,
        }),
        this.prisma.stockCountLine.count({
          where: {
            stockItemId,
            countedAt: { gt: variance.line.countedAt },
            count: { restaurantId, status: 'SUBMITTED' },
          },
        }),
      ]);
    const bills = await this.bills(restaurantId, [
      ...new Set(salesData.sales.map((s) => s.orderId)),
    ]);

    return {
      ingredient: {
        id: variance.stockItem.id,
        name: variance.stockItem.name,
        baseUnit: variance.stockItem.baseUnit,
        unitCost: variance.unitCost,
      },
      window,
      timeZone: variance.restaurant.timezone,
      servicePeriods: variance.restaurant.servicePeriods,
      variance: {
        id: variance.id,
        variance: variance.variance,
        variancePct: variance.variancePct,
        lossAmount: variance.lossAmount,
        opening: variance.opening,
        received: variance.received,
        waste: variance.waste,
        closing: variance.closing,
        actual: variance.actual,
        theoretical: variance.theoretical,
        voidedCooked: variance.voidedCooked,
        voidOutcomes: variance.voidOutcomes as VoidOutcomes,
        dishBreakdown: variance.dishBreakdown as DishUsage[],
      },
      counts: {
        previous: {
          type: 'count',
          id: variance.previousLine.id,
          label: stockCountLabel(variance.previousLine.count.number),
        },
        current: {
          type: 'count',
          id: variance.line.id,
          label: stockCountLabel(variance.line.count.number),
        },
      },
      sales: salesData.sales,
      voids: salesData.voids,
      receipts,
      wasteRecords,
      windowVoids,
      baselineVoids,
      bills,
      recounted: recounted > 0,
    };
  }

  /** Served usage per KOT line and the voids after cooking on those lines. */
  private async sales(
    restaurantId: string,
    stockItemId: string,
    createdAt: Prisma.DateTimeFilter,
  ): Promise<{ sales: EvidenceSale[]; voids: EvidenceVoid[] }> {
    const movements = await this.prisma.stockMovement.groupBy({
      by: ['kotItemId'],
      where: { restaurantId, stockItemId, kind: 'SALE', kotItemId: { not: null }, createdAt },
      _sum: { quantity: true },
      _max: { createdAt: true },
    });
    const ids = movements.flatMap((m) => m.kotItemId ?? []);
    if (!ids.length) return { sales: [], voids: [] };
    const lines = await this.prisma.kotItem.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        quantity: true,
        stockDeductedAt: true,
        componentMenuItem: { select: { name: true } },
        kot: {
          select: {
            id: true,
            kotNumber: true,
            orderId: true,
            acceptedAt: true,
            preparationEvents: {
              where: { status: 'PREPARING' },
              select: { createdAt: true },
              orderBy: { createdAt: 'asc' },
              take: 1,
            },
          },
        },
        orderItem: {
          select: { unitPrice: true, nameSnapshot: true, menuItem: { select: { name: true } } },
        },
        voids: {
          select: {
            id: true,
            quantity: true,
            kotStatusAtVoid: true,
            resolutionStatus: true,
            reasonName: true,
            voidedAt: true,
            wasteEntryId: true,
            chargedToGuest: true,
            servedToKotItemId: true,
            reason: { select: { usuallyInnocent: true } },
            voidedBy: person,
            orderCaptain: person,
            resolvedBy: person,
          },
          orderBy: { voidedAt: 'asc' },
        },
      },
    });
    const byId = new Map(lines.map((line) => [line.id, line]));

    const sales: EvidenceSale[] = [];
    const voids: EvidenceVoid[] = [];
    for (const movement of movements) {
      const line = movement.kotItemId ? byId.get(movement.kotItemId) : undefined;
      if (!line) continue;
      const quantity = new Decimal(movement._sum.quantity ?? 0).abs();
      const usage = usagePerUnit({
        kotItemId: line.id,
        kotQuantity: line.quantity,
        quantity,
        voids: line.voids,
      });
      if (!usage) continue;
      const cookedVoids = line.voids.filter(isCookedVoid);
      let voidedUnits = 0;
      for (const entry of cookedVoids) {
        const units = Math.min(entry.quantity, usage.cooked - voidedUnits);
        if (units <= 0) continue;
        voidedUnits += units;
        voids.push({
          id: entry.id,
          kotId: line.kot.id,
          kotNumber: line.kot.kotNumber,
          orderId: line.kot.orderId,
          dishName:
            line.componentMenuItem?.name ??
            line.orderItem.nameSnapshot ??
            line.orderItem.menuItem.name,
          quantity: units,
          usage: usage.perUnit.mul(units).toDecimalPlaces(3, Decimal.ROUND_HALF_UP),
          value: line.orderItem.unitPrice.mul(units),
          voidedAt: entry.voidedAt,
          // Stock is deducted the moment a dish is started (REST-182).
          cookingStartedAt:
            line.stockDeductedAt ?? line.kot.preparationEvents[0]?.createdAt ?? line.kot.acceptedAt,
          reasonName: entry.reasonName,
          innocent: entry.reason?.usuallyInnocent ?? false,
          voidedBy: entry.voidedBy,
          captain: entry.orderCaptain,
          resolution: entry.resolutionStatus,
          resolvedBy: entry.resolvedBy,
          wasteEntryId: entry.wasteEntryId,
          chargedToGuest: entry.chargedToGuest,
          servedToKotItemId: entry.servedToKotItemId,
        });
      }
      sales.push({
        kotId: line.kot.id,
        kotNumber: line.kot.kotNumber,
        orderId: line.kot.orderId,
        usage: quantity.minus(usage.perUnit.mul(voidedUnits)),
        at: movement._max.createdAt ?? new Date(0),
      });
    }
    return { sales, voids };
  }

  private async receipts(
    restaurantId: string,
    stockItemId: string,
    createdAt: Prisma.DateTimeFilter,
  ): Promise<EvidenceReceipt[]> {
    const rows = await this.prisma.stockMovement.findMany({
      where: { restaurantId, stockItemId, kind: 'RECEIPT', createdAt },
      select: {
        quantity: true,
        createdAt: true,
        receipt: { select: { id: true, number: true } },
        batch: {
          select: {
            receiptLine: {
              select: {
                id: true,
                purchaseOrderLine: { select: { quantity: true, quantityReceived: true } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    return rows.flatMap((row) =>
      row.receipt
        ? [
            {
              receiptId: row.receipt.id,
              label: `GRN-${row.receipt.number}`,
              lineId: row.batch?.receiptLine?.id ?? row.receipt.id,
              quantity: row.quantity,
              receivedAt: row.createdAt,
              purchaseOrderLine: row.batch?.receiptLine?.purchaseOrderLine ?? null,
            },
          ]
        : [],
    );
  }

  private async wasteRecords(
    restaurantId: string,
    stockItemId: string,
    createdAt: Prisma.DateTimeFilter,
  ): Promise<RecordRef[]> {
    const rows = await this.prisma.stockMovement.findMany({
      where: { restaurantId, stockItemId, kind: 'WASTE', wasteEntryId: { not: null }, createdAt },
      select: { wasteEntryId: true, wasteEntry: { select: { itemName: true } } },
      distinct: ['wasteEntryId'],
      take: 50,
    });
    return rows.flatMap((row) =>
      row.wasteEntryId
        ? [
            {
              type: 'waste' as const,
              id: row.wasteEntryId,
              label: `Waste · ${row.wasteEntry?.itemName ?? 'entry'}`,
            },
          ]
        : [],
    );
  }

  /** Voids after cooking anywhere in the restaurant, for per-person rates. */
  private async voidRates(
    restaurantId: string,
    voidedAt: Prisma.DateTimeFilter,
  ): Promise<{ voidedById: string; captainId: string | null }[]> {
    const rows = await this.prisma.kotItemVoid.findMany({
      where: { restaurantId, voidedAt, kotStatusAtVoid: { in: COOKED_STATUSES } },
      select: { voidedByUserId: true, orderCaptainUserId: true },
    });
    return rows.map((row) => ({
      voidedById: row.voidedByUserId,
      captainId: row.orderCaptainUserId,
    }));
  }

  private async bills(restaurantId: string, orderIds: readonly string[]): Promise<EvidenceBill[]> {
    if (!orderIds.length) return [];
    // Roots only: a split order's guests are child bills, and the root carries the order-wide totals.
    const rows = await this.prisma.bill.findMany({
      where: { restaurantId, orderId: { in: [...orderIds] }, parentBillId: null },
      select: {
        id: true,
        billNumber: true,
        orderId: true,
        status: true,
        subtotal: true,
        totalAmount: true,
        order: { select: { guestCount: true } },
        payments: { where: { status: 'COMPLETED' }, select: { paymentMethod: true } },
        // Guest bills an unsplit cancelled are not part of the current split.
        children: {
          where: LIVE_SPLIT_CHILDREN,
          select: {
            status: true,
            payments: { where: { status: 'COMPLETED' }, select: { paymentMethod: true } },
          },
        },
        events: {
          where: { kind: 'DISCOUNT_CHANGED' },
          select: { createdAt: true, reason: true, data: true, actor: person },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    const amount = (data: Prisma.JsonValue, key: string): Prisma.Decimal => {
      const value =
        data && typeof data === 'object' && !Array.isArray(data) ? data[key] : undefined;
      return typeof value === 'string' || typeof value === 'number' ? new Decimal(value) : ZERO;
    };
    return rows.map((row) => {
      // A split root is paid only once every child is paid; its payments live on the children.
      const isSplit = row.status === 'SPLIT';
      const childPayments = row.children.flatMap((child) => child.payments);
      const status = isSplit
        ? row.children.length > 0 && row.children.every((child) => child.status === 'PAID')
          ? 'PAID'
          : 'OPEN'
        : row.status;
      const payments = isSplit ? childPayments : row.payments;
      return {
        billId: row.id,
        billNumber: row.billNumber,
        orderId: row.orderId,
        status,
        subtotal: row.subtotal,
        totalAmount: row.totalAmount,
        guestCount: row.order.guestCount,
        paymentMethods: [...new Set(payments.map((p) => p.paymentMethod))],
        // Every order here came from SALE movements, so its food was cooked.
        cooked: true,
        discounts: row.events.map((event) => ({
          actor: event.actor,
          at: event.createdAt,
          before: amount(event.data, 'discountBefore'),
          after: amount(event.data, 'discountAfter'),
          reason: event.reason,
        })),
      };
    });
  }
}
