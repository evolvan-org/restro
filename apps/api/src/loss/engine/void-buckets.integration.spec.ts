import type { KotStatus, VoidResolutionStatus } from '@rms/db';
import { Prisma } from '@rms/db';

import { PrismaService } from '../../common/database/prisma.service';
import { type BucketVoid, voidLossBucket, voidLossBucketSql } from './void-buckets';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

const KOT_STATUSES: (KotStatus | null)[] = [null, 'PENDING', 'PREPARING', 'READY', 'COMPLETED'];
const RESOLUTIONS: VoidResolutionStatus[] = [
  'NOT_REQUIRED',
  'PENDING_RESOLUTION',
  'LOGGED_AS_WASTE',
  'SERVED_ELSEWHERE',
  'RETURNED_TO_STOCK',
  'GIVEN_TO_GUEST',
];
const SERVED_TO = '00000000-0000-0000-0000-000000000001';

const combinations: BucketVoid[] = KOT_STATUSES.flatMap((kotStatusAtVoid) =>
  RESOLUTIONS.flatMap((resolutionStatus) =>
    [false, true].flatMap((chargedToGuest) =>
      [null, SERVED_TO].map((servedToKotItemId) => ({
        kotStatusAtVoid,
        resolutionStatus,
        chargedToGuest,
        servedToKotItemId,
      })),
    ),
  ),
);

describe('voidLossBucket', () => {
  const base: BucketVoid = {
    kotStatusAtVoid: 'READY',
    resolutionStatus: 'PENDING_RESOLUTION',
    chargedToGuest: false,
    servedToKotItemId: null,
  };

  it('sorts voids the way Loss Detective does', () => {
    expect(voidLossBucket({ ...base, kotStatusAtVoid: 'PENDING' })).toBe('NOT_COOKED');
    expect(voidLossBucket({ ...base, kotStatusAtVoid: null })).toBe('NOT_COOKED');
    expect(voidLossBucket({ ...base, chargedToGuest: true })).toBe('GUEST_PAID');
    expect(voidLossBucket({ ...base, resolutionStatus: 'GIVEN_TO_GUEST' })).toBe('GUEST_PAID');
    expect(voidLossBucket({ ...base, resolutionStatus: 'RETURNED_TO_STOCK' })).toBe(
      'BACK_IN_STOCK',
    );
    expect(
      voidLossBucket({
        ...base,
        resolutionStatus: 'SERVED_ELSEWHERE',
        servedToKotItemId: SERVED_TO,
      }),
    ).toBe('BACK_IN_STOCK');
    expect(voidLossBucket({ ...base, resolutionStatus: 'LOGGED_AS_WASTE' })).toBe('WASTED');
    // Charged but logged as waste: the food was wasted, so it is not "paid away".
    expect(
      voidLossBucket({ ...base, resolutionStatus: 'LOGGED_AS_WASTE', chargedToGuest: true }),
    ).toBe('WASTED');
    expect(voidLossBucket(base)).toBe('UNEXPLAINED');
    // "Served elsewhere" with no linked table is unexplained, like Loss Detective's isSuspicious.
    expect(voidLossBucket({ ...base, resolutionStatus: 'SERVED_ELSEWHERE' })).toBe('UNEXPLAINED');
  });
});

describeWithPostgres('voidLossBucketSql', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  afterAll(() => prisma.$disconnect());

  it(`agrees with voidLossBucket on all ${combinations.length} combinations`, async () => {
    const rows = Prisma.join(
      combinations.map(
        (c, i) =>
          Prisma.sql`(${i}::int, ${c.kotStatusAtVoid}::text, ${c.resolutionStatus}::text, ${c.chargedToGuest}::boolean, ${c.servedToKotItemId}::uuid)`,
      ),
    );
    const result = await prisma.$queryRaw<{ i: number; bucket: string }[]>(Prisma.sql`
      SELECT v.i, ${voidLossBucketSql('v')} AS bucket
      FROM (VALUES ${rows})
        AS v(i, kot_status_at_void, resolution_status, charged_to_guest, served_to_kot_item_id)
      ORDER BY v.i
    `);
    expect(result.map((row) => row.bucket)).toEqual(combinations.map(voidLossBucket));
  });
});
