import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';

import { isNavItemVisible, NAV_ITEMS, type NavItem } from './navigation';

const holds =
  (...granted: Permission[]) =>
  (permission: Permission): boolean =>
    granted.includes(permission);
const includes =
  (...included: Feature[]) =>
  (feature: Feature): boolean =>
    included.includes(feature);
const item = (label: string): NavItem => {
  const found = NAV_ITEMS.find((candidate) => candidate.label === label);
  if (!found) throw new Error(`No nav item ${label}`);
  return found;
};

describe('isNavItemVisible', () => {
  const inventory = item('Inventory');

  it('hides an item whose module is missing even when the permission is held', () => {
    expect(isNavItemVisible(inventory, holds(Permission.INVENTORY_MANAGE), includes())).toBe(false);
  });

  it('shows an item when both the permission and the module pass', () => {
    expect(
      isNavItemVisible(inventory, holds(Permission.INVENTORY_MANAGE), includes(Feature.INVENTORY)),
    ).toBe(true);
  });

  it('hides an item the role cannot open even when the module is included', () => {
    expect(isNavItemVisible(inventory, holds(), includes(Feature.INVENTORY))).toBe(false);
  });

  it('keeps core items visible with no modules at all', () => {
    expect(isNavItemVisible(item('Orders'), holds(Permission.ORDER_READ), includes())).toBe(true);
  });

  it('hides every Silver-excluded item for a restaurant with no add-ons', () => {
    const everything = (): boolean => true;
    const visible = NAV_ITEMS.filter((navItem) =>
      isNavItemVisible(navItem, everything, includes()),
    ).map((navItem) => navItem.label);
    for (const label of [
      'QR orders',
      'Inventory',
      'Margins',
      'Waste',
      'Operating checks',
      'Loss Detective',
      'Guest feedback',
    ]) {
      expect(visible).not.toContain(label);
    }
  });
});
