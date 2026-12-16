import { Permission } from '@rms/permissions';

import { buildTourSteps, TOUR_STOPS, type TourStepData, visibleTourStops } from './tour-stops';

const holds =
  (...granted: Permission[]) =>
  (permission: Permission): boolean =>
    granted.includes(permission);
const everything = (): boolean => true;
const ids = (can: (permission: Permission) => boolean): string[] =>
  visibleTourStops(can).map((stop) => stop.id);

describe('visibleTourStops', () => {
  it('gives an owner every stop, grouped service → manage → settings → finish', () => {
    const stops = visibleTourStops(everything);
    expect(stops.map((stop) => stop.id)).toEqual(TOUR_STOPS.map((stop) => stop.id));
    const order = ['welcome', 'service', 'manage', 'settings', 'finish'];
    const groups = stops.map((stop) => order.indexOf(stop.group));
    expect(groups).toEqual([...groups].sort((a, b) => a - b));
  });

  it('only shows a captain the pages and controls their role can use', () => {
    const captain = holds(
      Permission.DASHBOARD_READ,
      Permission.FLOOR_READ,
      Permission.ORDER_READ,
      Permission.QR_ORDER_READ,
      Permission.RESERVATION_READ,
      Permission.KOT_READ,
    );
    expect(ids(captain)).toEqual([
      'welcome',
      'floor',
      'floor-attention',
      'orders',
      'qr-orders',
      'reservations',
      'settings',
      'stations',
      'done',
    ]);
  });

  it('drops the booking controls without reservation:write', () => {
    const readOnly = holds(Permission.DASHBOARD_READ, Permission.RESERVATION_READ);
    expect(ids(readOnly)).not.toContain('floor-walk-in');
    expect(ids(readOnly)).not.toContain('reservations-new');
    expect(ids(readOnly)).toContain('reservations');
  });

  it('needs every permission a stop requires', () => {
    const menuWriter = holds(Permission.MENU_READ, Permission.MENU_WRITE);
    expect(ids(menuWriter)).toContain('menu-add');
    expect(ids(menuWriter)).not.toContain('menu-import');
  });

  it('leaves out stops whose control the layout hides at this width', () => {
    expect(ids(everything)).toContain('floor-attention');
    const tablet = visibleTourStops(everything, 800).map((stop) => stop.id);
    expect(tablet).not.toContain('floor-attention');
    expect(tablet).toContain('stations');
    const phone = visibleTourStops(everything, 375).map((stop) => stop.id);
    expect(phone).not.toContain('floor-attention');
    expect(phone).not.toContain('stations');
  });

  it('has no tour for a role that sees no service or manage page', () => {
    expect(visibleTourStops(holds())).toEqual([]);
    expect(visibleTourStops(holds(Permission.KOT_READ))).toEqual([]);
  });
});

describe('buildTourSteps', () => {
  it('points each stop at its anchor and carries the page to open', () => {
    const steps = buildTourSteps(everything);
    const orders = steps.find((step) => (step.data as TourStepData).stopId === 'orders');
    expect(orders?.element).toBe('[data-tour="orders-title"]');
    expect(orders?.data).toEqual({ stopId: 'orders', href: '/orders' });
    const welcome = steps[0];
    expect(welcome?.element).toBeUndefined();
    expect(welcome?.data).toEqual({ stopId: 'welcome' });
  });

  it('translates every title and description', () => {
    for (const step of buildTourSteps(everything, (message) => `[${message}]`)) {
      expect(step.popover?.title).toMatch(/^\[.*\]$/);
      expect(step.popover?.description).toMatch(/^\[.*\]$/);
    }
  });
});
