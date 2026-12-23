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
 * The only places a restaurant with a lapsed plan can still write (REST-171). Adding a controller
 * here is a product decision: everything else must stay read-only until the owner renews.
 */
it('lets a lapsed restaurant write only to sign-in, profile and subscription routes', () => {
  const allowed = controllers(SRC)
    .filter((path) => readFileSync(path, 'utf8').includes('@AllowDuringLapse('))
    .map((path) => relative(SRC, path).split(sep).join('/'))
    .sort();
  expect(allowed).toEqual([
    'auth/auth.controller.ts',
    'subscriptions/subscriptions.controller.ts',
    'users/profile/profile.controller.ts',
  ]);
});
