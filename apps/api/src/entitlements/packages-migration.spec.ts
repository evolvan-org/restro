import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SEED_PACKAGES } from '@rms/entitlements';

/** Drift guard: the hand-written seed SQL must match SEED_PACKAGES. */
const MIGRATION = readFileSync(
  join(
    __dirname,
    '../../../../packages/db/prisma/migrations/20261221100000_packages_and_entitlements/migration.sql',
  ),
  'utf8',
);

describe('packages_and_entitlements migration', () => {
  it('seeds the package_features rows in SEED_PACKAGES', () => {
    const block = MIGRATION.slice(MIGRATION.indexOf('INSERT INTO "package_features"'));
    const rows = [...block.matchAll(/\('([a-z]+)', '([a-z-]+)'\)/g)].map(
      ([, pkg, feature]) => `${pkg}:${feature}`,
    );
    const expected = SEED_PACKAGES.flatMap((pkg) => pkg.features.map((f) => `${pkg.key}:${f}`));
    expect(rows.sort()).toEqual(expected.sort());
  });

  it('seeds each package with its prices and all-access flag', () => {
    for (const pkg of SEED_PACKAGES) {
      expect(MIGRATION).toContain(
        `'${pkg.key}', '${pkg.name}', '${pkg.description}', ${pkg.sortOrder}, ` +
          `${pkg.monthlyPricePaise}, ${pkg.annualPricePaise}, ${pkg.isAllAccess}, true`,
      );
    }
  });

  it('backfills existing restaurants to complimentary Diamond', () => {
    expect(MIGRATION).toMatch(/WHERE "key" = 'diamond'\), 'COMPLIMENTARY'/);
  });
});
