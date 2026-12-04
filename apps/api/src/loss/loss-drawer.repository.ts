import { Injectable } from '@nestjs/common';

import { PrismaService } from '../common/database/prisma.service';

const person = { select: { id: true, name: true } } as const;

/** Raw lifecycles behind the evidence drawer, tenant-scoped. */
@Injectable()
export class LossDrawerRepository {
  constructor(private readonly prisma: PrismaService) {}

  kot(restaurantId: string, id: string) {
    return this.prisma.kot.findFirst({
      where: { id, restaurantId },
      select: {
        kotNumber: true,
        destination: true,
        status: true,
        createdAt: true,
        createdByUser: person,
        order: { select: { table: { select: { tableNumber: true } }, guestCount: true } },
        items: {
          select: {
            quantity: true,
            voidedQuantity: true,
            nameSnapshot: true,
            orderItem: { select: { nameSnapshot: true, menuItem: { select: { name: true } } } },
          },
        },
        preparationEvents: {
          select: { action: true, status: true, reason: true, createdAt: true, recordedBy: person },
          orderBy: { createdAt: 'asc' },
        },
        itemVoids: {
          select: {
            quantity: true,
            reasonName: true,
            voidedAt: true,
            voidedBy: person,
            resolutionStatus: true,
          },
          orderBy: { voidedAt: 'asc' },
        },
      },
    });
  }

  bill(restaurantId: string, id: string) {
    return this.prisma.bill.findFirst({
      where: { id, restaurantId },
      select: {
        billNumber: true,
        status: true,
        subtotal: true,
        discountAmount: true,
        gstAmount: true,
        totalAmount: true,
        cancellationReason: true,
        order: { select: { guestCount: true, table: { select: { tableNumber: true } } } },
        events: {
          select: { kind: true, reason: true, data: true, createdAt: true, actor: person },
          orderBy: { createdAt: 'asc' },
        },
        payments: {
          select: {
            paymentMethod: true,
            amount: true,
            status: true,
            createdAt: true,
            recordedByUser: person,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
  }

  countLine(restaurantId: string, id: string) {
    return this.prisma.stockCountLine.findFirst({
      where: { id, count: { restaurantId } },
      select: {
        countedQuantity: true,
        enteredQuantity: true,
        enteredUnit: true,
        systemQuantity: true,
        source: true,
        countedAt: true,
        countedBy: person,
        stockItem: { select: { name: true, baseUnit: true } },
        count: {
          select: {
            number: true,
            blind: true,
            createdAt: true,
            submittedAt: true,
            appliedAt: true,
            startedBy: person,
            submittedBy: person,
            appliedBy: person,
          },
        },
      },
    });
  }

  receipt(restaurantId: string, id: string) {
    return this.prisma.inventoryReceipt.findFirst({
      where: { id, restaurantId },
      select: {
        number: true,
        supplierInvoiceNumber: true,
        createdAt: true,
        supplier: { select: { name: true } },
        purchaseOrder: { select: { number: true } },
        lines: {
          select: {
            quantity: true,
            unit: true,
            unitCost: true,
            stockItem: { select: { name: true } },
            purchaseOrderLine: { select: { quantity: true, quantityReceived: true } },
          },
        },
      },
    });
  }

  waste(restaurantId: string, id: string) {
    return this.prisma.wasteEntry.findFirst({
      where: { id, restaurantId },
      select: {
        itemName: true,
        quantity: true,
        unit: true,
        status: true,
        countedCost: true,
        createdAt: true,
        reason: { select: { name: true } },
        loggedBy: person,
        reviewedBy: person,
        reviewedAt: true,
      },
    });
  }

  itemVoid(restaurantId: string, id: string) {
    return this.prisma.kotItemVoid.findFirst({
      where: { id, restaurantId },
      select: {
        quantity: true,
        kotStatusAtVoid: true,
        reasonName: true,
        note: true,
        voidedAt: true,
        resolutionStatus: true,
        resolvedAt: true,
        resolutionNote: true,
        voidedBy: person,
        orderCaptain: person,
        resolvedBy: person,
        kot: { select: { kotNumber: true } },
        orderItem: {
          select: { nameSnapshot: true, unitPrice: true, menuItem: { select: { name: true } } },
        },
      },
    });
  }
}
