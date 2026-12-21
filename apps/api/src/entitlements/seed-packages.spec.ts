import { ALL_FEATURES, FEATURE_META, SEED_PACKAGES, type SeedPackageKey } from '@rms/entitlements';

function seed(key: SeedPackageKey) {
  const found = SEED_PACKAGES.find((pkg) => pkg.key === key);
  if (!found) throw new Error(`Missing seed package ${key}`);
  return found;
}

describe('SEED_PACKAGES', () => {
  it('has Silver empty and Gold as a subset of Platinum', () => {
    expect(seed('silver').features).toEqual([]);
    expect(seed('platinum').features).toEqual(expect.arrayContaining([...seed('gold').features]));
  });

  it('makes only Diamond all-access', () => {
    expect(SEED_PACKAGES.filter((pkg) => pkg.isAllAccess).map((pkg) => pkg.key)).toEqual([
      'diamond',
    ]);
  });

  it('prices annual at 10 x monthly', () => {
    for (const pkg of SEED_PACKAGES) {
      expect(pkg.annualPricePaise).toBe(pkg.monthlyPricePaise * 10);
    }
  });

  it('uses only catalog keys, each with display metadata', () => {
    for (const pkg of SEED_PACKAGES) {
      for (const feature of pkg.features) {
        expect(ALL_FEATURES).toContain(feature);
      }
    }
    expect(Object.keys(FEATURE_META).sort()).toEqual([...ALL_FEATURES].sort());
  });
});
