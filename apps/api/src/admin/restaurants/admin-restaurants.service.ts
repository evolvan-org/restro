import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  AdminAuditEntry,
  AdminRestaurantDetail,
  AdminRestaurantListQuery,
  AdminRestaurantListResponse,
  AdminRestaurantRow,
} from '@rms/api-contract';
import { resolveFeatures, subscriptionState } from '@rms/entitlements';

import { paymentDueAt } from '../../common/billing/billing-terms';
import { type AdminAuditRecord, AdminAuditRepository } from '../audit/admin-audit.repository';
import {
  type AdminRestaurantDetailRecord,
  type AdminRestaurantRecord,
  AdminRestaurantsRepository,
} from './admin-restaurants.repository';

const AUDIT_ENTRIES = 50;

@Injectable()
export class AdminRestaurantsService {
  constructor(
    private readonly repository: AdminRestaurantsRepository,
    private readonly audit: AdminAuditRepository,
  ) {}

  async list(query: AdminRestaurantListQuery): Promise<AdminRestaurantListResponse> {
    const { search, packageKey, state, page, pageSize } = query;
    const filter = { search, packageKey };
    const now = new Date();
    const [records, all, trial, active, lapsed, complimentary] = await Promise.all([
      this.repository.findPage(
        { ...filter, state },
        { skip: (page - 1) * pageSize, take: pageSize },
        now,
      ),
      this.repository.count(filter, undefined, now),
      this.repository.count(filter, 'TRIAL', now),
      this.repository.count(filter, 'ACTIVE', now),
      this.repository.count(filter, 'LAPSED', now),
      this.repository.count(filter, 'COMPLIMENTARY', now),
    ]);
    const totals = { TRIAL: trial, ACTIVE: active, LAPSED: lapsed, COMPLIMENTARY: complimentary };
    return {
      data: records.map((record) => toRow(record, now)),
      total: state ? totals[state] : all,
      page,
      pageSize,
      counts: { all, trial, active, lapsed, complimentary },
    };
  }

  async get(id: string): Promise<AdminRestaurantDetail> {
    const [record, audit] = await Promise.all([
      this.repository.findDetail(id),
      this.audit.listForRestaurant(id, AUDIT_ENTRIES),
    ]);
    if (!record) throw new NotFoundException('Restaurant not found');

    const { subscription } = record;
    return {
      ...toRow(record, new Date()),
      subscription: subscription && {
        isAllAccess: subscription.package.isAllAccess,
        pricePaise: subscription.pricePaise,
        startedAt: (subscription.currentPeriodStart ?? subscription.createdAt).toISOString(),
        pendingPackage: subscription.pendingPackage,
        pendingChangeAt: subscription.pendingChangeAt?.toISOString() ?? null,
      },
      entitlements: toEntitlements(record),
      audit: audit.map(toAuditEntry),
    };
  }
}

/** The time to pay is counted in India's time here, to read no more of the restaurant than needed. */
function toRow(record: AdminRestaurantRecord, now: Date): AdminRestaurantRow {
  const { subscription } = record;
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt.toISOString(),
    owner: record.users[0] ?? null,
    package: subscription && {
      id: subscription.package.id,
      key: subscription.package.key,
      name: subscription.package.name,
    },
    status: subscription?.status ?? null,
    state:
      subscription &&
      subscriptionState(subscription, now, undefined, (end) => paymentDueAt(end, 'Asia/Kolkata')),
    interval: subscription?.interval ?? null,
    trialEndsAt: subscription?.trialEndsAt?.toISOString() ?? null,
    currentPeriodEnd: subscription?.currentPeriodEnd?.toISOString() ?? null,
    complimentary: subscription?.status === 'COMPLIMENTARY',
    staffCount: record._count.users,
    lastActiveAt: record.lastActiveAt?.toISOString() ?? null,
  };
}

/** What the restaurant can use now, resolved the same way as its own requests. */
function toEntitlements(
  record: AdminRestaurantDetailRecord,
): AdminRestaurantDetail['entitlements'] {
  if (!record.subscription) return [];
  const sources = new Map(record.entitlements.map((row) => [row.featureKey, row.source]));
  return resolveFeatures({
    isAllAccess: record.subscription.package.isAllAccess,
    keys: [...sources.keys()],
  }).map((featureKey) => ({ featureKey, source: sources.get(featureKey) ?? 'PACKAGE' }));
}

function toAuditEntry(record: AdminAuditRecord): AdminAuditEntry {
  return {
    id: record.id,
    action: record.action,
    adminName: record.admin.name,
    reason: record.reason,
    before: record.before as AdminAuditEntry['before'],
    after: record.after as AdminAuditEntry['after'],
    createdAt: record.createdAt.toISOString(),
  };
}
