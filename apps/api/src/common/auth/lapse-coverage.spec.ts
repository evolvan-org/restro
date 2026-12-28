import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SRC = join(__dirname, '../..');

function controllers(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return controllers(path);
    return entry.name.endsWith('.controller.ts') ? [path] : [];
  });
}

/**
 * The only places a restaurant with a lapsed plan can still use (REST-172). Adding a controller
 * here is a product decision: everything else stays locked until the owner pays.
 */
it('lets a lapsed restaurant use only sign-in, profile, plan and subscription routes', () => {
  const allowed = controllers(SRC)
    .filter((path) => readFileSync(path, 'utf8').includes('@AllowDuringLapse('))
    .map((path) => relative(SRC, path).split(sep).join('/'))
    .sort();
  expect(allowed).toEqual([
    'auth/auth.controller.ts',
    'entitlements/entitlements.controller.ts',
    'subscriptions/invoices.controller.ts',
    'subscriptions/subscriptions.controller.ts',
    'users/profile/profile.controller.ts',
  ]);
});
