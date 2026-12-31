import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';

import { findSettingsItem, SETTINGS_NAV_GROUPS, visibleSettingsGroups } from './settings-nav';

const holds =
  (...granted: Permission[]) =>
  (permission: Permission): boolean =>
    granted.includes(permission);
const includes =
  (...included: Feature[]) =>
  (feature: Feature): boolean =>
    included.includes(feature);
const everything = (): boolean => true;
const segmentsOf = (groups: ReturnType<typeof visibleSettingsGroups>): string[] =>
  groups.flatMap((group) => group.items.map((item) => item.segment));

describe('SETTINGS_NAV_GROUPS', () => {
  it('lists each of the 23 settings pages exactly once', () => {
    const segments = SETTINGS_NAV_GROUPS.flatMap((group) => group.items.map((i) => i.segment));
    expect([...segments].sort()).toEqual(
      [
        'profile',
        'security',
        'general',
        'whatsapp',
        'plans',
        'team',
        'roles',
        'dining-sections',
        'tables',
        'floor-board',
        'qr-ordering',
        'menu-categories',
        'peg-sizes',
        'dispatch',
        'void-reasons',
        'payments',
        'tax-discounts',
        'printing',
        'cancellation-reasons',
        'day-closing',
        'waste-policy',
        'waste-reasons',
        'loss-detective',
      ].sort(),
    );
  });
});

describe('visibleSettingsGroups', () => {
  it('shows all 7 groups with every permission and module', () => {
    expect(visibleSettingsGroups(everything, everything)).toHaveLength(7);
  });

  it('shows only "Your account" with no permissions', () => {
    const groups = visibleSettingsGroups(holds(), everything);
    expect(groups.map((group) => group.label)).toEqual(['Your account']);
  });

  it('shows only Menu categories in "Menu and orders" with menu:read alone', () => {
    const groups = visibleSettingsGroups(holds(Permission.MENU_READ), everything);
    expect(groups.map((group) => group.id)).toEqual(['account', 'menu']);
    expect(groups[1]?.items.map((item) => item.label)).toEqual(['Menu categories']);
  });

  it('hides a link whose module is missing, and its group once nothing is left', () => {
    const groups = visibleSettingsGroups(everything, includes(Feature.WHATSAPP));
    expect(segmentsOf(groups)).toContain('whatsapp');
    expect(segmentsOf(groups)).not.toContain('qr-ordering');
    expect(groups.map((group) => group.id)).not.toContain('waste');
  });
});

describe('findSettingsItem', () => {
  it('finds a page whatever the role', () => {
    expect(findSettingsItem('plans')?.label).toBe('Plans and billing');
  });

  it('returns undefined for an unknown page', () => {
    expect(findSettingsItem('nope')).toBeUndefined();
  });
});
