import { Permission } from '@rms/permissions';

import { TOUR_PREVIEW_IDS } from './previews';
import {
  buildTourSteps,
  TOUR_STOPS,
  tourSections,
  type TourStepData,
  visibleTourStops,
} from './tour-stops';

const holds =
  (...granted: Permission[]) =>
  (permission: Permission): boolean =>
    granted.includes(permission);
const everything = (): boolean => true;
const ids = (can: (permission: Permission) => boolean): string[] =>
  visibleTourStops(can, everything).map((stop) => stop.id);
const data = (step: { data?: unknown }): TourStepData => step.data as TourStepData;

describe('visibleTourStops', () => {
  it('gives an owner every stop, grouped service → manage → settings → finish', () => {
    const stops = visibleTourStops(everything, everything);
    expect(stops.map((stop) => stop.id)).toEqual(TOUR_STOPS.map((stop) => stop.id));
    const order = ['service', 'manage', 'settings', 'finish'];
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
    const tablet = visibleTourStops(everything, everything, { viewportWidth: 800 }).map(
      (stop) => stop.id,
    );
    expect(tablet).not.toContain('floor-attention');
    expect(tablet).toContain('stations');
    const phone = visibleTourStops(everything, everything, { viewportWidth: 375 }).map(
      (stop) => stop.id,
    );
    expect(phone).not.toContain('floor-attention');
    expect(phone).not.toContain('stations');
  });

  it('tours only the chosen sections, always ending on the closing card', () => {
    const stops = visibleTourStops(everything, everything, { sections: ['manage'] });
    expect(new Set(stops.map((stop) => stop.group))).toEqual(new Set(['manage', 'finish']));
    expect(stops.at(-1)?.id).toBe('done');
  });

  it('has no tour for a role that sees no service or manage page', () => {
    expect(visibleTourStops(holds(), everything)).toEqual([]);
    expect(visibleTourStops(holds(Permission.KOT_READ), everything)).toEqual([]);
  });

  it('gives every stop with a preview a scene that exists', () => {
    for (const stop of TOUR_STOPS) {
      if (stop.preview) expect(TOUR_PREVIEW_IDS).toContain(stop.preview);
    }
  });
});

describe('tourSections', () => {
  it('summarises the role’s sections with stop counts and at least a minute each', () => {
    const sections = tourSections(everything, everything);
    expect(sections.map((section) => section.id)).toEqual(['service', 'manage', 'settings']);
    for (const section of sections) {
      expect(section.stops).toBeGreaterThan(0);
      expect(section.minutes).toBeGreaterThanOrEqual(1);
    }
  });

  it('leaves out sections the role has no stops in', () => {
    const captain = holds(Permission.DASHBOARD_READ, Permission.ORDER_READ);
    expect(tourSections(captain, everything).map((section) => section.id)).toEqual([
      'service',
      'settings',
    ]);
  });
});

describe('buildTourSteps', () => {
  it('points each stop at its anchor and carries the page to open', () => {
    const steps = buildTourSteps(everything, everything);
    const orders = steps.find((step) => data(step).stopId === 'orders');
    expect(orders?.element).toBe('[data-tour="orders-title"]');
    expect(orders?.data).toEqual({ stopId: 'orders', href: '/orders' });
    expect(data(steps.at(-1) ?? {}).stopId).toBe('done');
  });

  it('turns an interactive stop into a click-it step and the panel it opens', () => {
    const steps = buildTourSteps(everything, everything);
    const index = steps.findIndex((step) => data(step).stopId === 'floor-walk-in');
    const [action, panel] = [steps[index], steps[index + 1]];
    expect(action?.element).toBe('[data-tour="floor-seat-walk-in"]');
    expect(data(action ?? {}).kind).toBe('action');
    expect(action?.popover?.nextBtnText).toBe('Skip');
    expect(panel?.element).toBe('[data-slot="sheet-content"]');
    expect(data(panel ?? {})).toMatchObject({ kind: 'panel', close: 'escape' });

    const reservation = steps.find(
      (step) => data(step).stopId === 'reservations-new' && data(step).kind === 'panel',
    );
    expect(data(reservation ?? {}).close).toEqual({ button: '[aria-label="Close form"]' });
  });

  it('translates every title and description', () => {
    for (const step of buildTourSteps(everything, everything, (message) => `[${message}]`)) {
      expect(step.popover?.title).toMatch(/^\[.*\]$/);
      expect(step.popover?.description).toMatch(/^\[.*\]$/);
    }
  });
});
