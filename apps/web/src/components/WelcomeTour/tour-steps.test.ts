import { Permission } from '@rms/permissions';

import { buildTourSteps } from './tour-steps';

const holds =
  (...granted: Permission[]) =>
  (permission: Permission): boolean =>
    granted.includes(permission);
const everything = (): boolean => true;

describe('buildTourSteps', () => {
  it('gives an owner the welcome card, then floor board, orders and menu in sidebar order', () => {
    const steps = buildTourSteps(everything, true);
    expect(steps.map((step) => step.popover?.title)).toEqual([
      'Welcome to Restro',
      'Floor board',
      'Orders',
      'Menu items',
    ]);
    expect(steps[0]?.element).toBeUndefined();
    expect(steps.slice(1).map((step) => step.element)).toEqual([
      '[data-tour="nav-floor"]',
      '[data-tour="nav-orders"]',
      '[data-tour="nav-menu"]',
    ]);
  });

  it('only shows the stops the role can see in the sidebar', () => {
    const steps = buildTourSteps(holds(Permission.ORDER_READ), true);
    expect(steps.map((step) => step.popover?.title)).toEqual(['Welcome to Restro', 'Orders']);
  });

  it('has no tour for a role that sees none of the stops', () => {
    expect(buildTourSteps(holds(), true)).toEqual([]);
  });

  it('uses centred cards that point to the menu on narrow screens', () => {
    const steps = buildTourSteps(everything, false);
    expect(steps.every((step) => step.element === undefined)).toBe(true);
    expect(steps[1]?.popover?.description).toContain('☰ menu');
  });

  it('translates every title and description', () => {
    const steps = buildTourSteps(everything, true, (message) => `[${message}]`);
    for (const step of steps) {
      expect(step.popover?.title).toMatch(/^\[.*\]$/);
      expect(step.popover?.description).toMatch(/^\[.*\]$/);
    }
  });
});
