import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';

import { getRouteFeature, getRoutePermissions } from './route-access';

describe('getRouteFeature', () => {
  it('inherits the parent module on a sub-route without its own', () => {
    expect(getRouteFeature('/inventory/stock-count')).toBe(Feature.INVENTORY);
    expect(getRouteFeature('/waste/review')).toBe(Feature.WASTE);
  });

  it('returns undefined for core routes', () => {
    expect(getRouteFeature('/orders')).toBeUndefined();
    expect(getRouteFeature('/restaurant/settings/general')).toBeUndefined();
  });

  it('lets the longest match win', () => {
    expect(getRouteFeature('/inventory')).toBe(Feature.INVENTORY);
    expect(getRouteFeature('/inventory/scan-invoice')).toBe(Feature.AI_SCANS);
    expect(getRouteFeature('/inventory/loss')).toBe(Feature.LOSS_DETECTIVE);
    expect(getRouteFeature('/menu/import')).toBe(Feature.AI_SCANS);
    expect(getRouteFeature('/menu/items')).toBeUndefined();
  });

  it('does not match a path that only shares a prefix', () => {
    expect(getRouteFeature('/inventory-report')).toBeUndefined();
  });

  it('gates the add-on settings tabs', () => {
    expect(getRouteFeature('/restaurant/settings/qr-ordering')).toBe(Feature.QR_ORDERING);
    expect(getRouteFeature('/restaurant/settings/printing')).toBe(Feature.THERMAL_PRINTING);
    expect(getRouteFeature('/restaurant/settings/void-reasons')).toBe(Feature.VOID_CONTROLS);
    expect(getRouteFeature('/restaurant/settings/loss-detective')).toBe(Feature.LOSS_DETECTIVE);
    expect(getRouteFeature('/restaurant/settings/waste-reasons')).toBe(Feature.WASTE);
    expect(getRouteFeature('/restaurant/settings/whatsapp')).toBe(Feature.WHATSAPP);
  });
});

describe('getRoutePermissions', () => {
  it('opens the Dispatch screen and its settings by their own permissions', () => {
    expect(getRoutePermissions('/dispatch')).toEqual([Permission.KOT_DISPATCH]);
    expect(getRoutePermissions('/restaurant/settings/dispatch')).toEqual([
      Permission.SETTINGS_READ,
    ]);
  });

  it('opens the plans page to everyone, unlike the rest of settings', () => {
    expect(getRoutePermissions('/restaurant/settings/plans')).toBeNull();
    expect(getRoutePermissions('/restaurant/settings/payments')).not.toBeNull();
  });

  it('requires task:read for operating checks', () => {
    expect(getRoutePermissions('/operating-tasks')).toEqual([Permission.TASK_READ]);
    expect(getRouteFeature('/operating-tasks')).toBe(Feature.OPERATING_TASKS);
  });
});
