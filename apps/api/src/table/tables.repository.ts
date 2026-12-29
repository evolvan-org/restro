import { Injectable } from '@nestjs/common';
import { requiresTableWithoutActiveService } from '@rms/api-contract';
import { Prisma, SYSTEM_TABLE_STATUSES, UserStatus } from '@rms/db';
import {
  getLiveReservationFloor,
  getReservationHoldWindow,
  getReservationOverlapWindow,
  MAX_RESERVATION_GRACE_MINUTES,
} from '@rms/shared';

import { roleAccessSelect } from '../common/auth/role-access';
import { PrismaService } from '../common/database/prisma.service';
import {
  findReservationGraceMinutes,
  holdingReservationWhere,
  liveReservationWhere,
} from '../common/database/reservation-scope';
import {
  linkMergedTables,
  lockTables,
  reconcileRestaurantTableStatuses,
  reconcileTableStatus,
  setTableLifecycleStatus,
  updateTableStatusIfCurrent,
} from '../common/database/table-lifecycle';

const builtInStatusCodes = SYSTEM_TABLE_STATUSES.map(({ code }) => code);
const selectableStatus = {
  isActive: true,
  isSystem: true,
  code: { in: builtInStatusCodes },
} satisfies Prisma.TableStatusWhereInput;

const mergeMemberSelect = { id: true, tableNumber: true, capacity: true } as const;
const mergeMembersOrder = [{ tableNumber: 'asc' as const }, { id: 'asc' as const }];
const secondaryTablesSelect = {
  select: { table: { select: mergeMemberSelect } },
  orderBy: { table: { tableNumber: 'asc' as const } },
} as const;

/**
 * REST-144: `reservations` loads only rows that can be the table's current reservation at `asOf`
 * (the seated party, or a booking in its hold window, bounded with the largest allowed grace so it
 * is a safe superset). `toRestaurantTable` then applies the exact rule (selectTableReservation)
 * with the restaurant's own grace, which the record carries in `restaurant`.
 */
const restaurantTableSelect = (
  restaurantId: string,
  completedOrderIds: string[] = [],
  asOf: Date = new Date(),
) =>
  ({
    id: true,
    tableNumber: true,
    capacity: true,
    isActive: true,
    statusChangedAt: true,
    createdAt: true,
    updatedAt: true,
    captainUserId: true,
    captain: { select: { id: true, name: true, role: { select: roleAccessSelect } } },
    // Merged groups (REST-117): live links, plus bookings that hold this table with others.
    mergedIntoTableId: true,
    mergedTables: { select: mergeMemberSelect, orderBy: mergeMembersOrder },
    mergedInto: {
      select: {
        ...mergeMemberSelect,
        mergedTables: { select: mergeMemberSelect, orderBy: mergeMembersOrder },
      },
    },
    reservationTables: {
      where: {
        reservation: {
          status: 'BOOKED',
          reservationAt: {
            gte: getReservationHoldWindow(asOf, MAX_RESERVATION_GRACE_MINUTES).from,
            lte: getReservationHoldWindow(asOf, MAX_RESERVATION_GRACE_MINUTES).to,
          },
        },
      },
      select: {
        reservation: {
          select: {
            id: true,
            reservationAt: true,
            table: { select: mergeMemberSelect },
            secondaryTables: secondaryTablesSelect,
          },
        },
      },
    },
    restaurant: { select: { reservationGraceMinutes: true } },
    reservations: {
      where: { restaurantId, ...holdingReservationWhere(asOf, MAX_RESERVATION_GRACE_MINUTES) },
      select: {
        id: true,
        reservationAt: true,
        partySize: true,
        status: true,
        notes: true,
        guest: { select: { id: true, guestName: true, phoneNumber: true } },
        secondaryTables: secondaryTablesSelect,
      },
      orderBy: [{ reservationAt: 'asc' }, { id: 'asc' }],
    },
    qrSessions: {
      where: { status: 'OPEN' },
      select: {
        id: true,
        reservationId: true,
        createdAt: true,
        guests: {
          select: {
            id: true,
            displayName: true,
            guest: { select: { phoneNumber: true } },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 1,
    },
    orders: {
      where: {
        restaurantId,
        OR: [{ status: { in: ['OPEN', 'SUBMITTED'] } }, { id: { in: completedOrderIds } }],
      },
      select: {
        id: true,
        status: true,
        openedAt: true,
        completedAt: true,
        bills: {
          where: { parentBillId: null },
          take: 1,
          select: { id: true, billNumber: true, status: true },
        },
        _count: {
          select: { kots: { where: { restaurantId, voidedAt: null, readyAt: { not: null } } } },
        },
        // Any ticket the kitchen started blocks voiding the whole order (REST-115).
        kots: {
          where: { restaurantId, voidedAt: null, status: { not: 'PENDING' } },
          select: { id: true },
          take: 1,
        },
      },
      orderBy: [{ openedAt: 'desc' }, { id: 'desc' }],
    },
    section: {
      select: {
        id: true,
        name: true,
      },
    },
    currentStatus: {
      select: {
        id: true,
        code: true,
        name: true,
      },
    },
  }) satisfies Prisma.RestaurantTableSelect;

const sectionSelect = {
  id: true,
  name: true,
} satisfies Prisma.DiningSectionSelect;

const statusSelect = {
  id: true,
  code: true,
  name: true,
} satisfies Prisma.TableStatusSelect;

const lifecycleStatusSelect = {
  id: true,
  code: true,
  name: true,
  sortOrder: true,
} satisfies Prisma.TableStatusSelect;

const captainCandidateSelect = {
  id: true,
  restaurantId: true,
  name: true,
  status: true,
  role: { select: roleAccessSelect },
} satisfies Prisma.UserSelect;

export type CaptainCandidate = Prisma.UserGetPayload<{ select: typeof captainCandidateSelect }>;

export type TableRecord = Prisma.RestaurantTableGetPayload<{
  select: ReturnType<typeof restaurantTableSelect>;
}>;
export type DiningSectionRecord = Prisma.DiningSectionGetPayload<{ select: typeof sectionSelect }>;
export type TableStatusRecord = Prisma.TableStatusGetPayload<{ select: typeof statusSelect }>;
export type LifecycleStatusRecord = Prisma.TableStatusGetPayload<{
  select: typeof lifecycleStatusSelect;
}>;

export type TablePageFilters = {
  search?: string;
  sectionId?: string;
  statusId?: string;
  isActive?: boolean;
  skip: number;
  take: number;
};

export type TableDetails = {
  tableNumber: string;
  capacity: number;
  sectionId: string;
  currentStatusId: string;
  captainUserId?: string | null;
};

export type CaptainAssignment = {
  captainUserId: string | null;
  tables: { tableId: string; expectedCaptainUserId: string | null }[];
};

export type TableActiveContext = {
  statusCode: string;
  hasActiveOrder: boolean;
  hasActiveReservation: boolean;
  section: { isActive: boolean } | null;
  sectionChanged: boolean;
};

export type MergeCandidate = {
  id: string;
  tableNumber: string;
  sectionId: string;
  isActive: boolean;
  mergedIntoTableId: string | null;
  linkedCount: number;
  statusCode: string;
  /** A booking that holds the table within 90 minutes of now. */
  hasUpcomingBooking: boolean;
};

export type MergeContext = {
  primary: MergeCandidate | null;
  added: (MergeCandidate | null)[];
};

export type UnmergeContext = {
  table: { id: string; tableNumber: string; mergedIntoTableId: string | null } | null;
  linkedCount: number;
  hasActiveOrder: boolean;
};

export class TableNumberConflictError extends Error {
  constructor() {
    super('Table number is already in use in this section');
    this.name = TableNumberConflictError.name;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class TablesRepository {
  constructor(private readonly prisma: PrismaService) {}

  reconcileStatuses(restaurantId: string): Promise<Date> {
    return this.prisma.$transaction((tx) => reconcileRestaurantTableStatuses(tx, restaurantId));
  }

  async reconcileAllStatuses(): Promise<void> {
    const restaurants = await this.prisma.restaurantTable.findMany({
      distinct: ['restaurantId'],
      select: { restaurantId: true },
    });
    for (const { restaurantId } of restaurants) {
      await this.reconcileStatuses(restaurantId);
    }
  }

  /** Every active table, or only those `captainUserId` captains when given. */
  async findActiveBoard(
    restaurantId: string,
    captainUserId?: string,
    includeUnassignedMergeMembers = false,
    asOf?: Date,
  ): Promise<TableRecord[]> {
    const completedOrderIds = await this.latestCompletedOrderIds(restaurantId);
    const active = { restaurantId, isActive: true };
    let where: Prisma.RestaurantTableWhereInput = {
      ...active,
      ...(captainUserId && { captainUserId }),
    };
    if (captainUserId && includeUnassignedMergeMembers) {
      const assigned = { ...active, captainUserId };
      where = {
        ...active,
        OR: [
          { captainUserId },
          {
            captainUserId: null,
            OR: [
              { mergedTables: { some: assigned } },
              { mergedInto: { is: assigned } },
              // An assigned secondary can make its unassigned siblings visible too.
              { mergedInto: { is: { ...active, mergedTables: { some: assigned } } } },
            ],
          },
        ],
      };
    }
    return this.prisma.restaurantTable.findMany({
      where,
      select: restaurantTableSelect(restaurantId, completedOrderIds, asOf),
      orderBy: [{ tableNumber: 'asc' }, { id: 'asc' }],
    });
  }

  async findPage(
    restaurantId: string,
    filters: TablePageFilters,
    asOf?: Date,
  ): Promise<{ items: TableRecord[]; total: number }> {
    const completedOrderIds = await this.latestCompletedOrderIds(restaurantId);
    const where: Prisma.RestaurantTableWhereInput = {
      restaurantId,
      ...(filters.search && {
        tableNumber: { contains: filters.search, mode: 'insensitive' },
      }),
      ...(filters.sectionId && { sectionId: filters.sectionId }),
      ...(filters.statusId && { currentStatusId: filters.statusId }),
      ...(filters.isActive !== undefined && { isActive: filters.isActive }),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.restaurantTable.findMany({
        where,
        select: restaurantTableSelect(restaurantId, completedOrderIds, asOf),
        orderBy: [{ tableNumber: 'asc' }, { id: 'asc' }],
        skip: filters.skip,
        take: filters.take,
      }),
      this.prisma.restaurantTable.count({ where }),
    ]);

    return { items, total };
  }

  async findById(restaurantId: string, tableId: string): Promise<TableRecord | null> {
    const completedOrderIds = await this.latestCompletedOrderIds(restaurantId);
    return this.prisma.restaurantTable.findFirst({
      where: { id: tableId, restaurantId },
      select: restaurantTableSelect(restaurantId, completedOrderIds),
    });
  }

  private async latestCompletedOrderIds(restaurantId: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT ON (o.table_id) o.id
      FROM orders o
      JOIN restaurant_tables t ON t.id = o.table_id AND t.restaurant_id = o.restaurant_id
      JOIN table_statuses s ON s.id = t.current_status_id AND s.restaurant_id = t.restaurant_id
      WHERE o.restaurant_id = ${restaurantId}::uuid AND o.status = 'COMPLETED'
        AND s.code = 'NEEDS_CLEANING'
      ORDER BY o.table_id, o.completed_at DESC NULLS LAST, o.id DESC
    `;
    return rows.map((row) => row.id);
  }

  findCaptainCandidate(restaurantId: string, userId: string): Promise<CaptainCandidate | null> {
    return this.prisma.user.findFirst({
      where: { id: userId, restaurantId },
      select: captainCandidateSelect,
    });
  }

  listActiveUsers(restaurantId: string): Promise<CaptainCandidate[]> {
    return this.prisma.user.findMany({
      where: { restaurantId, status: UserStatus.ACTIVE },
      select: captainCandidateSelect,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  async updateCaptain(
    restaurantId: string,
    tableId: string,
    captainUserId: string | null,
  ): Promise<TableRecord | null> {
    const { count } = await this.prisma.restaurantTable.updateMany({
      where: { id: tableId, restaurantId },
      data: { captainUserId },
    });
    return count === 0 ? null : this.findById(restaurantId, tableId);
  }

  async findByIds(restaurantId: string, tableIds: string[]): Promise<TableRecord[]> {
    if (tableIds.length === 0) return [];
    const completedOrderIds = await this.latestCompletedOrderIds(restaurantId);
    return this.prisma.restaurantTable.findMany({
      where: { restaurantId, id: { in: tableIds } },
      select: restaurantTableSelect(restaurantId, completedOrderIds),
      orderBy: [{ tableNumber: 'asc' }, { id: 'asc' }],
    });
  }

  /**
   * Applies each captain change only while the table still has the captain the caller saw
   * (compare-and-set), and moves the table's upcoming BOOKED reservations with it, all in one
   * transaction. Returns null, changing nothing, when any table is not in the restaurant.
   */
  updateCaptainsIfCurrent(
    restaurantId: string,
    assignments: CaptainAssignment[],
  ): Promise<{ appliedIds: string[]; conflictIds: string[] } | null> {
    const tableIds = assignments.flatMap((assignment) => assignment.tables.map((t) => t.tableId));
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.restaurantTable.count({
        where: { restaurantId, id: { in: tableIds } },
      });
      if (found !== tableIds.length) return null;
      // REST-144: an overdue booking is a no-show in waiting; it keeps the captain it had.
      const liveFrom = getLiveReservationFloor(
        new Date(),
        await findReservationGraceMinutes(tx, restaurantId),
      );

      const appliedIds: string[] = [];
      const conflictIds: string[] = [];
      for (const { captainUserId, tables } of assignments) {
        const applied: string[] = [];
        for (const { tableId, expectedCaptainUserId } of tables) {
          const { count } = await tx.restaurantTable.updateMany({
            where: { id: tableId, restaurantId, captainUserId: expectedCaptainUserId },
            data: { captainUserId },
          });
          (count === 1 ? applied : conflictIds).push(tableId);
        }
        if (applied.length > 0) {
          await tx.reservation.updateMany({
            where: {
              restaurantId,
              tableId: { in: applied },
              status: 'BOOKED',
              reservationAt: { gte: liveFrom },
            },
            data: { captainUserId },
          });
          appliedIds.push(...applied);
        }
      }
      return { appliedIds, conflictIds };
    });
  }

  /** Open QR table visits on this table, so their guest phones can be told about changes. */
  async findOpenQrSessionIds(restaurantId: string, tableId: string): Promise<string[]> {
    const sessions = await this.prisma.qrSession.findMany({
      where: { restaurantId, tableId, status: 'OPEN' },
      select: { id: true },
    });
    return sessions.map((session) => session.id);
  }

  /** Ends every open QR visit on the table (e.g. it was cleaned for the next party). */
  async closeOpenQrSessions(restaurantId: string, tableId: string): Promise<string[]> {
    const ids = await this.findOpenQrSessionIds(restaurantId, tableId);
    if (ids.length) {
      await this.prisma.qrSession.updateMany({
        where: { id: { in: ids }, restaurantId, status: 'OPEN' },
        data: { status: 'CLOSED', closedAt: new Date() },
      });
    }
    return ids;
  }

  findSection(restaurantId: string, sectionId: string): Promise<DiningSectionRecord | null> {
    return this.prisma.diningSection.findFirst({
      where: { id: sectionId, restaurantId },
      select: sectionSelect,
    });
  }

  findStatus(restaurantId: string, statusId: string): Promise<TableStatusRecord | null> {
    return this.prisma.tableStatus.findFirst({
      where: { id: statusId, restaurantId, ...selectableStatus },
      select: statusSelect,
    });
  }

  findDefaultStatus(restaurantId: string): Promise<TableStatusRecord | null> {
    return this.prisma.tableStatus.findFirst({
      where: { restaurantId, isSystem: true, isActive: true, code: 'AVAILABLE' },
      select: statusSelect,
    });
  }

  findSections(restaurantId: string): Promise<DiningSectionRecord[]> {
    return this.prisma.diningSection.findMany({
      where: { restaurantId, isActive: true },
      select: sectionSelect,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });
  }

  findStatuses(restaurantId: string): Promise<TableStatusRecord[]> {
    return this.prisma.tableStatus.findMany({
      where: { restaurantId, ...selectableStatus },
      select: statusSelect,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });
  }

  async findLifecycleStatuses(restaurantId: string): Promise<LifecycleStatusRecord[]> {
    return this.prisma.tableStatus.findMany({
      where: { restaurantId, ...selectableStatus },
      select: lifecycleStatusSelect,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { code: 'asc' }],
    });
  }

  async findLifecycleStatus(
    restaurantId: string,
    code: string,
  ): Promise<LifecycleStatusRecord | null> {
    return this.prisma.tableStatus.findFirst({
      where: { restaurantId, ...selectableStatus, AND: { code } },
      select: lifecycleStatusSelect,
    });
  }

  async isTableNumberTaken(
    restaurantId: string,
    sectionId: string,
    tableNumber: string,
    excludeTableId?: string,
  ): Promise<boolean> {
    const table = await this.prisma.restaurantTable.findFirst({
      where: {
        restaurantId,
        sectionId,
        tableNumber: { equals: tableNumber, mode: 'insensitive' },
        ...(excludeTableId && { id: { not: excludeTableId } }),
      },
      select: { id: true },
    });

    return table !== null;
  }

  async create(
    restaurantId: string,
    data: TableDetails,
    validateSection: (section: { isActive: boolean } | null) => void,
  ): Promise<TableRecord> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const section = await this.lockSection(tx, restaurantId, data.sectionId);
        validateSection(section);
        return tx.restaurantTable.create({
          data: { restaurantId, ...data },
          select: restaurantTableSelect(restaurantId),
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new TableNumberConflictError();
      }
      throw error;
    }
  }

  async update(
    restaurantId: string,
    tableId: string,
    data: Partial<TableDetails>,
    validateSection: (section: { isActive: boolean } | null) => void,
  ): Promise<TableRecord | null> {
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        if (data.sectionId !== undefined) {
          validateSection(await this.lockSection(tx, restaurantId, data.sectionId));
        }
        await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
        return tx.restaurantTable.updateMany({ where: { id: tableId, restaurantId }, data });
      });
      return updated.count === 0 ? null : this.findById(restaurantId, tableId);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new TableNumberConflictError();
      }
      throw error;
    }
  }

  async updateActiveState(
    restaurantId: string,
    tableId: string,
    isActive: boolean,
    validate: (context: TableActiveContext) => void,
  ): Promise<TableRecord | null> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const candidate = await tx.restaurantTable.findFirst({
        where: { id: tableId, restaurantId },
        select: { sectionId: true },
      });
      if (!candidate) return false;
      const section = isActive
        ? await this.lockSection(tx, restaurantId, candidate.sectionId)
        : null;
      await tx.$queryRaw`SELECT id FROM restaurant_tables WHERE id = ${tableId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
      const table = await tx.restaurantTable.findFirst({
        where: { id: tableId, restaurantId },
        select: { sectionId: true, currentStatus: { select: { code: true } } },
      });
      if (!table) return false;
      const graceMinutes = await findReservationGraceMinutes(tx, restaurantId);
      const [order, reservation] = await Promise.all([
        tx.order.findFirst({
          where: { restaurantId, tableId, status: { in: ['OPEN', 'SUBMITTED'] } },
          select: { id: true },
        }),
        // REST-144: an overdue booking (past its grace, awaiting the no-show sweep) doesn't block.
        tx.reservation.findFirst({
          where: { restaurantId, tableId, ...liveReservationWhere(new Date(), graceMinutes) },
          select: { id: true },
        }),
      ]);
      validate({
        statusCode: table.currentStatus.code,
        hasActiveOrder: Boolean(order),
        hasActiveReservation: Boolean(reservation),
        section,
        sectionChanged: table.sectionId !== candidate.sectionId,
      });
      await tx.restaurantTable.updateMany({
        where: { id: tableId, restaurantId },
        data: { isActive },
      });
      return true;
    });
    return updated ? this.findById(restaurantId, tableId) : null;
  }

  private async lockSection(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    sectionId: string,
  ): Promise<{ isActive: boolean } | null> {
    await tx.$queryRaw`SELECT id FROM dining_sections WHERE id = ${sectionId}::uuid AND restaurant_id = ${restaurantId}::uuid FOR UPDATE`;
    return tx.diningSection.findFirst({
      where: { id: sectionId, restaurantId },
      select: { isActive: true },
    });
  }

  /**
   * Links `tableIds` to the primary in one transaction (REST-117). The primary keeps its order,
   * bill and QR session; added tables take an Occupied primary's status and join its seated party.
   * Returns every table id of the group, primary first, or null when the primary is missing.
   */
  mergeTables(
    restaurantId: string,
    primaryTableId: string,
    tableIds: string[],
    actorUserId: string,
    validate: (context: MergeContext) => void,
  ): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      await lockTables(tx, restaurantId, [primaryTableId, ...tableIds]);
      const now = new Date();
      const window = getReservationOverlapWindow(now);
      const graceMinutes = await findReservationGraceMinutes(tx, restaurantId);
      const load = async (tableId: string): Promise<MergeCandidate | null> => {
        const table = await tx.restaurantTable.findFirst({
          where: { id: tableId, restaurantId },
          select: {
            id: true,
            tableNumber: true,
            sectionId: true,
            isActive: true,
            mergedIntoTableId: true,
            currentStatus: { select: { code: true } },
            _count: { select: { mergedTables: true } },
          },
        });
        if (!table) return null;
        const booking = await tx.reservation.findFirst({
          where: {
            restaurantId,
            reservationAt: { gt: window.from, lt: window.to },
            AND: [
              liveReservationWhere(now, graceMinutes),
              { OR: [{ tableId }, { secondaryTables: { some: { tableId } } }] },
            ],
          },
          select: { id: true },
        });
        return {
          id: table.id,
          tableNumber: table.tableNumber,
          sectionId: table.sectionId,
          isActive: table.isActive,
          mergedIntoTableId: table.mergedIntoTableId,
          linkedCount: table._count.mergedTables,
          statusCode: table.currentStatus.code,
          hasUpcomingBooking: Boolean(booking),
        };
      };
      const primary = await load(primaryTableId);
      const added = [];
      for (const tableId of tableIds) added.push(await load(tableId));
      validate({ primary, added });

      await linkMergedTables(tx, restaurantId, primaryTableId, tableIds);
      if (primary?.statusCode === 'OCCUPIED') {
        for (const tableId of tableIds) {
          await setTableLifecycleStatus(tx, restaurantId, tableId, 'OCCUPIED', actorUserId);
        }
        const seated = await tx.reservation.findFirst({
          where: { restaurantId, tableId: primaryTableId, status: 'SEATED' },
          select: { id: true },
        });
        if (seated) {
          await tx.reservationTable.createMany({
            data: tableIds.map((tableId) => ({ restaurantId, reservationId: seated.id, tableId })),
            skipDuplicates: true,
          });
        }
      }
      const linked = await tx.restaurantTable.findMany({
        where: { restaurantId, mergedIntoTableId: primaryTableId },
        select: { id: true },
      });
      return [primaryTableId, ...linked.map((table) => table.id)];
    });
  }

  /**
   * Dissolves the group (primary id) or detaches one linked table, then reconciles the detached
   * tables so a seated party stays only on the primary. Returns every table id of the old group.
   */
  unmergeTables(
    restaurantId: string,
    tableId: string,
    validate: (context: UnmergeContext) => void,
  ): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      const table = await tx.restaurantTable.findFirst({
        where: { id: tableId, restaurantId },
        select: { id: true, tableNumber: true, mergedIntoTableId: true },
      });
      const primaryTableId = table?.mergedIntoTableId ?? tableId;
      const members = await tx.restaurantTable.findMany({
        where: { restaurantId, mergedIntoTableId: primaryTableId },
        select: { id: true },
      });
      const memberIds = members.map((member) => member.id);
      await lockTables(tx, restaurantId, [primaryTableId, ...memberIds]);
      const activeOrder = await tx.order.findFirst({
        where: { restaurantId, tableId: primaryTableId, status: { in: ['OPEN', 'SUBMITTED'] } },
        select: { id: true },
      });
      validate({ table, linkedCount: memberIds.length, hasActiveOrder: Boolean(activeOrder) });

      const detached = tableId === primaryTableId ? memberIds : [tableId];
      await tx.restaurantTable.updateMany({
        where: { restaurantId, id: { in: detached }, mergedIntoTableId: primaryTableId },
        data: { mergedIntoTableId: null },
      });
      await tx.reservationTable.deleteMany({
        where: {
          restaurantId,
          tableId: { in: detached },
          reservation: { tableId: primaryTableId, status: { in: ['BOOKED', 'SEATED'] } },
        },
      });
      for (const id of detached) await reconcileTableStatus(tx, restaurantId, id);
      return [primaryTableId, ...memberIds];
    });
  }

  async updateStatus(
    restaurantId: string,
    tableId: string,
    input: {
      fromStatusId: string;
      toStatusId: string;
      toStatusCode: string;
      actorUserId: string;
      reason: string | null;
      captainUserId?: string;
    },
  ): Promise<'updated' | 'missing' | 'stale' | 'forbidden' | 'open-order' | 'seated-reservation'> {
    return this.prisma.$transaction(async (tx) => {
      // Read the current assignment under the same lock used for the status write.
      const [current] = await tx.$queryRaw<
        {
          currentStatusId: string;
          captainUserId: string | null;
          mergedIntoTableId?: string | null;
          hasLinkedTables?: boolean;
        }[]
      >`
        SELECT current_status_id AS "currentStatusId", captain_user_id AS "captainUserId",
          merged_into_table_id AS "mergedIntoTableId",
          EXISTS (
            SELECT 1 FROM restaurant_tables linked WHERE linked.merged_into_table_id = rt.id
          ) AS "hasLinkedTables"
        FROM restaurant_tables rt
        WHERE id = ${tableId}::uuid AND restaurant_id = ${restaurantId}::uuid
        FOR UPDATE OF rt
      `;
      if (!current) return 'missing';
      if (input.captainUserId && current.captainUserId !== input.captainUserId) return 'forbidden';
      if (current.currentStatusId !== input.fromStatusId) return 'stale';

      if (requiresTableWithoutActiveService(input.toStatusCode)) {
        const order = await tx.order.findFirst({
          where: { restaurantId, tableId, status: { in: ['OPEN', 'SUBMITTED'] } },
          select: { id: true },
        });
        if (order) return 'open-order';
        const seated = await tx.reservation.findFirst({
          where: { restaurantId, tableId, status: 'SEATED' },
          select: { id: true },
        });
        if (seated) return 'seated-reservation';
      }

      const changedAt = new Date();
      const updated = await updateTableStatusIfCurrent(
        tx,
        restaurantId,
        tableId,
        input.fromStatusId,
        input.toStatusId,
        changedAt,
      );
      if (!updated) return 'stale';

      await tx.tableStatusAuditLog.create({
        data: {
          restaurantId,
          tableId,
          fromStatusId: input.fromStatusId,
          toStatusId: input.toStatusId,
          actorUserId: input.actorUserId,
          isManual: true,
          reason: input.reason,
          createdAt: changedAt,
        },
      });

      // A merged group changes status together (REST-117): members still on the old status follow.
      if (!current.mergedIntoTableId && !current.hasLinkedTables) return 'updated';
      const primaryTableId = current.mergedIntoTableId ?? tableId;
      const members = await tx.restaurantTable.findMany({
        where: {
          restaurantId,
          id: { not: tableId },
          currentStatusId: input.fromStatusId,
          OR: [{ id: primaryTableId }, { mergedIntoTableId: primaryTableId }],
        },
        select: { id: true },
      });
      for (const member of members) {
        if (
          await updateTableStatusIfCurrent(
            tx,
            restaurantId,
            member.id,
            input.fromStatusId,
            input.toStatusId,
            changedAt,
          )
        ) {
          await tx.tableStatusAuditLog.create({
            data: {
              restaurantId,
              tableId: member.id,
              fromStatusId: input.fromStatusId,
              toStatusId: input.toStatusId,
              actorUserId: input.actorUserId,
              isManual: true,
              reason: input.reason,
              createdAt: changedAt,
            },
          });
        }
      }
      return 'updated';
    });
  }
}
