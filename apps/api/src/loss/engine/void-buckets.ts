import { Prisma } from '@rms/db';

import { isCookedVoid, isPaidAway, stockReturned, type VarianceVoid } from './variance';

/*
 * What became of a voided dish, in the order Loss Detective reasons about it. Only WASTED and
 * UNEXPLAINED lost food the restaurant paid for; the rest cost nothing (never cooked), collected
 * the revenue anyway (guest paid) or came back (put back in stock, or served to a table whose own
 * ticket deducted it).
 */
export const VOID_LOSS_BUCKETS = [
  'NOT_COOKED',
  'GUEST_PAID',
  'BACK_IN_STOCK',
  'WASTED',
  'UNEXPLAINED',
] as const;

export type VoidLossBucket = (typeof VOID_LOSS_BUCKETS)[number];

/** Buckets that count towards loss value. */
export const LOSS_BUCKETS: readonly VoidLossBucket[] = ['WASTED', 'UNEXPLAINED'];

export const VOID_LOSS_BUCKET_LABELS: Record<VoidLossBucket, string> = {
  NOT_COOKED: 'Not cooked',
  GUEST_PAID: 'Guest paid',
  BACK_IN_STOCK: 'Back in stock',
  WASTED: 'Wasted',
  UNEXPLAINED: 'Unexplained',
};

export type BucketVoid = Pick<
  VarianceVoid,
  'kotStatusAtVoid' | 'resolutionStatus' | 'chargedToGuest' | 'servedToKotItemId'
>;

/** The bucket for one void, from the variance engine's own rules. */
export function voidLossBucket(entry: BucketVoid): VoidLossBucket {
  if (!isCookedVoid(entry)) return 'NOT_COOKED';
  if (isPaidAway(entry)) return 'GUEST_PAID';
  if (stockReturned(entry)) return 'BACK_IN_STOCK';
  if (entry.resolutionStatus === 'LOGGED_AS_WASTE') return 'WASTED';
  return 'UNEXPLAINED';
}

/**
 * The same rules as SQL over a `kot_item_voids` row aliased `alias`, for aggregate queries. Kept
 * next to `voidLossBucket` and held equal to it by void-buckets.integration.spec.ts.
 */
export function voidLossBucketSql(alias: string): Prisma.Sql {
  const v = (column: string): Prisma.Sql => Prisma.raw(`${alias}.${column}`);
  const stockBack = Prisma.sql`(${v('resolution_status')} = 'RETURNED_TO_STOCK' OR ${v('served_to_kot_item_id')} IS NOT NULL)`;
  return Prisma.sql`CASE
    WHEN ${v('kot_status_at_void')} IS NULL
      OR ${v('kot_status_at_void')} NOT IN ('PREPARING', 'READY', 'COMPLETED') THEN 'NOT_COOKED'
    WHEN ${v('resolution_status')} = 'GIVEN_TO_GUEST'
      OR (${v('charged_to_guest')} AND ${v('resolution_status')} <> 'LOGGED_AS_WASTE' AND NOT ${stockBack})
      THEN 'GUEST_PAID'
    WHEN ${stockBack} THEN 'BACK_IN_STOCK'
    WHEN ${v('resolution_status')} = 'LOGGED_AS_WASTE' THEN 'WASTED'
    ELSE 'UNEXPLAINED'
  END`;
}
