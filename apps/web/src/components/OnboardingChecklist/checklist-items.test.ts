import type { SetupChecklistResponse } from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';

import { buildChecklistItems } from './checklist-items';

const holds =
  (...granted: Permission[]) =>
  (permission: Permission): boolean =>
    granted.includes(permission);
const everything = (): boolean => true;

function data(overrides: Partial<SetupChecklistResponse> = {}): SetupChecklistResponse {
  return {
    details: false,
    floor: false,
    menu: false,
    inventory: false,
    team: false,
    missingRecipeCount: 0,
    firstReservation: false,
    firstOrder: false,
    firstKot: false,
    firstPaidBill: false,
    ...overrides,
  };
}

const freshTour = { available: true, done: false };

describe('buildChecklistItems', () => {
  it('gives an owner setup, first-service and tour items, in order', () => {
    const items = buildChecklistItems(everything, everything, data(), freshTour);
    expect(items.map((item) => item.id)).toEqual([
      'details',
      'floor',
      'menu',
      'inventory',
      'team',
      'recipes',
      'reservation',
      'order',
      'kot',
      'bill',
      'tour',
    ]);
    expect(items.every((item) => !item.done)).toBe(true);
  });

  it('gives a captain only the service items their role allows', () => {
    const captain = holds(Permission.RESERVATION_WRITE, Permission.ORDER_WRITE);
    const items = buildChecklistItems(captain, everything, data(), freshTour);
    expect(items.map((item) => item.id)).toEqual(['reservation', 'order', 'kot', 'tour']);
  });

  it('marks items done from the restaurant’s data and the user’s tour', () => {
    const items = buildChecklistItems(
      everything,
      everything,
      data({ details: true, floor: true, firstOrder: true, firstPaidBill: true }),
      { available: true, done: true },
    );
    const done = items.filter((item) => item.done).map((item) => item.id);
    expect(done).toEqual(['details', 'floor', 'order', 'bill', 'tour']);
  });

  it('only counts recipes as done once there is a menu with every recipe in place', () => {
    const recipes = (overrides: Partial<SetupChecklistResponse>): boolean | undefined =>
      buildChecklistItems(everything, everything, data(overrides), freshTour).find(
        (item) => item.id === 'recipes',
      )?.done;
    expect(recipes({ menu: false, missingRecipeCount: 0 })).toBe(false);
    expect(recipes({ menu: true, missingRecipeCount: 2 })).toBe(false);
    expect(recipes({ menu: true, missingRecipeCount: 0 })).toBe(true);
  });

  it('gives every item but the tour a guide, and the tour item replays the tour', () => {
    const items = buildChecklistItems(everything, everything, data(), freshTour);
    for (const item of items) {
      if (item.id === 'tour') {
        expect(item.replaysTour).toBe(true);
        expect(item.guide).toBeUndefined();
      } else {
        expect(item.guide?.href).toMatch(/^\//);
      }
    }
  });

  it('has no checklist for a role with nothing to do, even with a tour', () => {
    expect(buildChecklistItems(holds(Permission.KOT_READ), everything, data(), freshTour)).toEqual(
      [],
    );
    expect(
      buildChecklistItems(holds(Permission.ORDER_READ), everything, data(), {
        available: false,
        done: false,
      }),
    ).toEqual([]);
  });

  it('offers to continue a tour left halfway, and only ticks it once finished', () => {
    const items = buildChecklistItems(everything, everything, data(), {
      available: true,
      done: true,
      progress: { step: 9, total: 27 },
    });
    const tour = items.find((item) => item.id === 'tour');
    expect(tour).toMatchObject({
      title: 'Continue the product tour',
      resumeAt: { step: 9, total: 27 },
      done: false,
    });

    const finished = buildChecklistItems(everything, everything, data(), {
      available: true,
      done: true,
      progress: null,
    }).find((item) => item.id === 'tour');
    expect(finished).toMatchObject({ title: 'Take the product tour', done: true });
    expect(finished?.resumeAt).toBeUndefined();
  });

  it('leaves the tour item out when the role has no tour', () => {
    const items = buildChecklistItems(holds(Permission.ORDER_WRITE), everything, data(), {
      available: false,
      done: false,
    });
    expect(items.map((item) => item.id)).toEqual(['order', 'kot']);
  });

  it('leaves out inventory and recipes when the package has no inventory (REST-167)', () => {
    const withoutInventory = (feature: Feature): boolean => feature !== Feature.INVENTORY;
    const ids = buildChecklistItems(everything, withoutInventory, data(), freshTour).map(
      (item) => item.id,
    );
    expect(ids).not.toContain('inventory');
    expect(ids).not.toContain('recipes');
    expect(ids).toContain('menu');
  });
});
