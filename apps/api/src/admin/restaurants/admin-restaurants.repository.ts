import { Injectable } from '@nestjs/common';
import type { AdminRestaurantStateFilter } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import { PrismaService } from '../../common/database/prisma.service';

/**
 * Everything the Master Admin may see about a restaurant. An explicit select, never `include`:
 * orders, bills, menu, guests and revenue must not be reachable from here (pinned by a test).
 */
export const adminRestaurantSelect = {
  id: true,
  name: true,
  createdAt: true,
  lastActiveAt: true,
  users: {
    where: { role: { isOwner: true } },
    orderBy: { createdAt: 'asc' },
    take: 1,
    select: { name: true, email: true, phone: true },
  },
  _count: { select: { users: { where: { status: 'ACTIVE' } } } },
  subscription: {
    select: {
      status: true,
      interval: true,
      trialEndsAt: true,
      currentPeriodEnd: true,
      graceUntil: true,
      package: { select: { id: true, key: true, name: true } },
    },
  },
} satisfies Prisma.RestaurantSelect;

export const adminRestaurantDetailSelect = {
  ...adminRestaurantSelect,
  subscription: {
    select: {
      ...adminRestaurantSelect.subscription.select,
      pricePaise: true,
      currentPeriodStart: true,
      createdAt: true,
      pendingChangeAt: true,
      package: { select: { id: true, key: true, name: true, isAllAccess: true } },
      pendingPackage: { select: { id: true, key: true, name: true } },
    },
  },
  entitlements: { select: { featureKey: true, source: true } },
} satisfies Prisma.RestaurantSelect;

export type AdminRestaurantRecord = Prisma.RestaurantGetPayload<{
  select: typeof adminRestaurantSelect;
}>;
export type AdminRestaurantDetailRecord = Prisma.RestaurantGetPayload<{
  select: typeof adminRestaurantDetailSelect;
}>;

export interface AdminRestaurantFilter {
  search?: string;
  packageKey?: string;
}

/** The 7 days to pay, plus the day the invoice comes. */
const PAYMENT_WINDOW_MS = 8 * 24 * 60 * 60_000;

/**
 * `subscriptionState` from `@rms/entitlements` as a filter; complimentary is its own state here.
 * Counts the time to pay an invoice from the moment the term ended, so it can be hours off.
 */
export function subscriptionStateWhere(
  state: AdminRestaurantStateFilter,
  now: Date,
): Prisma.RestaurantSubscriptionWhereInput {
  const endedBy = new Date(now.getTime() - PAYMENT_WINDOW_MS);
  switch (state) {
    case 'COMPLIMENTARY':
      return { status: 'COMPLIMENTARY' };
    case 'TRIAL':
      return {
        status: 'TRIALING',
        OR: [{ trialEndsAt: { gt: endedBy } }, { graceUntil: { gt: now } }],
      };
    case 'ACTIVE':
      return {
        status: 'ACTIVE',
        OR: [
          { currentPeriodEnd: null },
          { currentPeriodEnd: { gt: endedBy } },
          { graceUntil: { gt: now } },
        ],
      };
    case 'LAPSED':
      return {
        OR: [
          { status: { in: ['EXPIRED', 'CANCELED'] } },
          {
            status: 'TRIALING',
            AND: [
              { OR: [{ trialEndsAt: null }, { trialEndsAt: { lte: endedBy } }] },
              { OR: [{ graceUntil: null }, { graceUntil: { lte: now } }] },
            ],
          },
          {
            status: 'ACTIVE',
            currentPeriodEnd: { lte: endedBy },
            OR: [{ graceUntil: null }, { graceUntil: { lte: now } }],
          },
        ],
      };
  }
}

function filterWhere({ search, packageKey }: AdminRestaurantFilter): Prisma.RestaurantWhereInput[] {
  const where: Prisma.RestaurantWhereInput[] = [];
  if (search) {
    const contains = { contains: search, mode: 'insensitive' as const };
    where.push({
      OR: [
        { name: contains },
        {
          users: {
            some: {
              role: { isOwner: true },
              OR: [{ name: contains }, { email: contains }, { phone: contains }],
            },
          },
        },
      ],
    });
  }
  if (packageKey) where.push({ subscription: { is: { package: { key: packageKey } } } });
  return where;
}

@Injectable()
export class AdminRestaurantsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Most recently active first; never-active restaurants last. */
  findPage(
    filter: AdminRestaurantFilter & { state?: AdminRestaurantStateFilter },
    page: { skip: number; take: number },
    now: Date,
  ): Promise<AdminRestaurantRecord[]> {
    return this.prisma.restaurant.findMany({
      where: where(filter, filter.state, now),
      orderBy: [{ lastActiveAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      ...page,
      select: adminRestaurantSelect,
    });
  }

  count(
    filter: AdminRestaurantFilter,
    state: AdminRestaurantStateFilter | undefined,
    now: Date,
  ): Promise<number> {
    return this.prisma.restaurant.count({ where: where(filter, state, now) });
  }

  findDetail(id: string): Promise<AdminRestaurantDetailRecord | null> {
    return this.prisma.restaurant.findUnique({
      where: { id },
      select: adminRestaurantDetailSelect,
    });
  }
}

function where(
  filter: AdminRestaurantFilter,
  state: AdminRestaurantStateFilter | undefined,
  now: Date,
): Prisma.RestaurantWhereInput {
  const conditions = filterWhere(filter);
  if (state) conditions.push({ subscription: { is: subscriptionStateWhere(state, now) } });
  return { AND: conditions };
}
