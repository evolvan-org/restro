import { BadRequestException, ConflictException } from '@nestjs/common';
import { getReservationOverlapWindow, hasOverlap, RESERVATION_DURATION_MINUTES } from '@rms/shared';

import type { ReservationTableContext } from './reservations.repository';

export type TableAllocation = {
  /** Primary table: owns the order, bill and QR session. */
  tableId: string;
  /** Merged tables in the primary's section (REST-117). */
  secondaryTableIds: string[];
  partySize: number;
  reservationAt: Date;
  excludeId?: string;
  /** Seat now (walk-in): every newly occupied table must also be Available right now. */
  immediate?: boolean;
  /** The host confirmed that the walk-in is the party already using the primary table. */
  attachingToPrimaryVisit?: boolean;
};

/**
 * Validates a single- or multi-table allocation inside the caller's locked transaction: active,
 * one section, not merged elsewhere, combined capacity, and no booking within the 90-minute hold.
 */
export async function assertTablesAvailable(
  context: ReservationTableContext,
  allocation: TableAllocation,
): Promise<{ captainUserId: string | null }> {
  if (allocation.secondaryTableIds.includes(allocation.tableId)) {
    throw new BadRequestException({
      message: ['secondaryTableIds: The primary table cannot also be a merged table'],
    });
  }

  const tables = [];
  for (const tableId of [allocation.tableId, ...allocation.secondaryTableIds]) {
    const table = await context.findTable(tableId);
    if (!table || !table.isActive) {
      throw new BadRequestException({ message: ['tableId: Table not found or inactive'] });
    }
    tables.push(table);
  }
  const [primary] = tables;
  if (!primary)
    throw new BadRequestException({ message: ['tableId: Table not found or inactive'] });
  const merged = tables.length > 1;

  if (tables.some((table) => table.sectionId !== primary.sectionId)) {
    throw new BadRequestException({
      message: ['secondaryTableIds: Tables can only be merged within one section'],
    });
  }
  if (primary.mergedIntoTableId) {
    throw new ConflictException(
      `Table ${primary.tableNumber} is linked to another table. Seat the party on its primary table.`,
    );
  }
  const linkedElsewhere = tables.find(
    (table) => table.mergedIntoTableId && table.mergedIntoTableId !== primary.id,
  );
  if (linkedElsewhere) {
    throw new ConflictException(
      `Table ${linkedElsewhere.tableNumber} is already merged with another table`,
    );
  }

  if (allocation.immediate) {
    const busy = tables.find(
      (table) =>
        table.currentStatus.code !== 'AVAILABLE' &&
        !(allocation.attachingToPrimaryVisit && table.id === primary.id),
    );
    if (busy) {
      throw new ConflictException(
        merged
          ? `Table ${busy.tableNumber} is not available. Every merged table must be Available.`
          : 'This table is not available for a walk-in',
      );
    }
  }

  const capacity = tables.reduce((sum, table) => sum + table.capacity, 0);
  if (allocation.partySize > capacity) {
    throw new BadRequestException({
      message: [
        merged
          ? 'partySize: Party size exceeds the combined capacity of the selected tables'
          : 'partySize: Party size exceeds the capacity of the selected table',
      ],
    });
  }

  for (const table of tables) {
    if (allocation.attachingToPrimaryVisit && table.id === primary.id) continue;
    const overlap = await context.findOverlap({
      tableId: table.id,
      ...getReservationOverlapWindow(allocation.reservationAt),
      excludeId: allocation.excludeId,
    });
    if (overlap && hasOverlap(allocation.reservationAt, overlap.reservationAt)) {
      throw new ConflictException(
        merged
          ? `Table ${table.tableNumber} is already reserved within ${RESERVATION_DURATION_MINUTES} minutes of the requested time`
          : `This table is already reserved within ${RESERVATION_DURATION_MINUTES} minutes of the requested time`,
      );
    }
  }

  return { captainUserId: primary.captainUserId };
}
