import type { ItemVoid } from '@rms/api-contract';

import { lineName, voidReasonText } from '../orders/orders.mapper';
import type { ItemVoidRecord } from './voids.repository';

export function toItemVoid(record: ItemVoidRecord): ItemVoid {
  const line = record.orderItem;
  return {
    id: record.id,
    orderId: record.orderId,
    orderItemId: record.orderItemId,
    kotId: record.kotId,
    kotItemId: record.kotItemId,
    kotNumber: record.kot?.kotNumber ?? null,
    destination: record.kot?.destination ?? null,
    tableNumber: record.order.table.tableNumber,
    itemName:
      record.kotItem?.nameSnapshot ??
      line.nameSnapshot ??
      lineName(line.menuItem.name, line.variantName),
    menuItemId: record.kotItem?.componentMenuItemId ?? line.menuItemId,
    variantId: line.variantId,
    quantity: record.quantity,
    kotStatusAtVoid: record.kotStatusAtVoid,
    reason: voidReasonText(record),
    voidedBy: {
      id: record.voidedBy.id,
      name: record.voidedBy.name,
      role: record.voidedBy.role.name,
    },
    voidedAt: record.voidedAt.toISOString(),
    resolutionStatus: record.resolutionStatus,
    resolvedBy: record.resolvedBy,
    resolvedAt: record.resolvedAt?.toISOString() ?? null,
    resolutionNote: record.resolutionNote,
    wasteEntryId: record.wasteEntryId,
    chargedToGuest: record.chargedToGuest,
    stationWaste: record.stationWaste,
    servedTo: record.servedTo && {
      kotItemId: record.servedTo.id,
      tableNumber: record.servedTo.kot.order.table.tableNumber,
      kotNumber: record.servedTo.kot.kotNumber,
    },
  };
}
