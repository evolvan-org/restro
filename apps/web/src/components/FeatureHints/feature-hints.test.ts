import { Permission } from '@rms/permissions';

import { FEATURE_HINTS, visibleFeatureHints } from './feature-hints';

const holds =
  (...granted: Permission[]) =>
  (permission: Permission): boolean =>
    granted.includes(permission);
const everything = (): boolean => true;
const ids = (can: (permission: Permission) => boolean, dismissed: string[] = []): string[] =>
  visibleFeatureHints(can, everything, new Set(dismissed)).map((hint) => hint.id);

describe('visibleFeatureHints', () => {
  it('gives an owner every tip', () => {
    expect(ids(everything)).toEqual(FEATURE_HINTS.map((hint) => hint.id));
  });

  it('only gives a role the tips for features it can use', () => {
    const captain = holds(Permission.DASHBOARD_READ, Permission.ORDER_READ);
    expect(ids(captain)).toEqual(['help-menu']);
    const chef = holds(Permission.MENU_READ, Permission.MENU_WRITE, Permission.MENU_SCAN);
    expect(ids(chef)).toContain('menu-import');
    expect(ids(chef)).not.toContain('inventory-scan');
  });

  it('leaves out tips the user has already read or used', () => {
    expect(ids(everything, ['help-menu', 'loss'])).not.toEqual(
      expect.arrayContaining(['help-menu']),
    );
    expect(ids(everything, ['help-menu', 'loss'])).not.toContain('loss');
  });

  it('anchors every tip on a data-tour id', () => {
    for (const hint of FEATURE_HINTS) expect(hint.anchor).toMatch(/^[a-z-]+$/);
  });
});
