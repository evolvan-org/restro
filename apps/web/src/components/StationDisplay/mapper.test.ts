import type { KotItem, KotQueueItem } from '@rms/api-contract';

import { withItemChanges } from '@/lib/kot-items';

import { ticketGroups, urgencyOf, workingSince } from './mapper';

const NOW = Date.parse('2026-12-28T12:00:00.000Z');
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();
const station = { warnMin: 10, lateMin: 20 };

function dish(id: string, overrides: Partial<KotItem> = {}): KotItem {
  return {
    id,
    orderItemId: `line-${id}`,
    menuItemId: 'menu',
    name: id,
    quantity: 1,
    specialInstructions: null,
    status: 'PREPARING',
    voidedQuantity: 0,
    voidReason: null,
    coveredBy: [],
    servingGroup: 1,
    calledAt: ago(5),
    readyQuantity: 0,
    servedQuantity: 0,
    ...overrides,
  };
}

const waiting = dish('cake', { servingGroup: 3, status: 'PENDING', calledAt: null });
const ready = { status: 'READY', readyQuantity: 1 } as const;

describe('ticket timer', () => {
  it('counts from the oldest dish that is started and not ready', () => {
    const items = [
      dish('soup', { ...ready, calledAt: ago(30) }),
      dish('naan', { servingGroup: 2, calledAt: ago(12) }),
      dish('dal', { servingGroup: 2, calledAt: ago(11) }),
      waiting,
    ];
    expect(workingSince({ items })).toBe(ago(12));
    expect(urgencyOf({ items }, station, NOW)).toBe('warn');
  });

  it('is never late while only the captain is being waited for', () => {
    const items = [dish('soup', { ...ready, calledAt: ago(60) }), waiting];
    const preparation = { targetSeconds: 60 } as KotQueueItem['preparation'];
    expect(workingSince({ items })).toBeNull();
    expect(urgencyOf({ items }, station, NOW)).toBe('ok');
    expect(urgencyOf({ items, preparation }, station, NOW)).toBe('ok');
  });

  it('ignores voided dishes', () => {
    const items = [dish('soup', { voidedQuantity: 1, calledAt: ago(60) })];
    expect(urgencyOf({ items }, station, NOW)).toBe('ok');
  });
});

describe('ticketGroups', () => {
  it('says what each group is waiting for', () => {
    const groups = ticketGroups([
      waiting,
      dish('naan', { servingGroup: 2, status: 'PENDING' }),
      dish('soup', { status: 'COMPLETED', readyQuantity: 1, servedQuantity: 1 }),
    ]);
    expect(
      groups.map(({ group, fresh, waiting: held, served }) => [group, fresh.length, held, served]),
    ).toEqual([
      [1, 0, false, true],
      [2, 1, false, false],
      [3, 0, true, false],
    ]);
  });
});

describe('withItemChanges', () => {
  const ticket = (items: KotItem[]) => ({ status: 'PREPARING', items }) as KotQueueItem;
  const naan = dish('naan', { quantity: 6, readyQuantity: 1 });

  it('shows part quantities and undo without finishing the dish', () => {
    const two = withItemChanges(ticket([naan]), {
      action: 'READY',
      items: [{ id: 'naan', expectedReadyQuantity: 1, readyQuantity: 6 }],
    });
    expect(two).toMatchObject({ status: 'READY', items: [{ status: 'READY' }] });
    const undone = withItemChanges(two, {
      action: 'READY',
      items: [{ id: 'naan', expectedReadyQuantity: 6, readyQuantity: 0 }],
    });
    expect(undone).toMatchObject({ status: 'PREPARING', items: [{ readyQuantity: 0 }] });
  });

  it('keeps a ticket started when its started dish was voided', () => {
    const voided = dish('soup', { voidedQuantity: 1 });
    const next = dish('naan', { status: 'PENDING' });
    const start = { action: 'START' as const, itemIds: ['other'] };
    expect(withItemChanges(ticket([voided, next]), start).status).toBe('PREPARING');
  });

  it('keeps the ticket until the last group is served', () => {
    const soup = dish('soup', ready);
    const serve = { action: 'SERVE' as const, items: [{ id: 'soup', quantity: 1 }] };
    expect(withItemChanges(ticket([soup, waiting]), serve).status).toBe('PREPARING');
    expect(withItemChanges(ticket([soup]), serve).status).toBe('COMPLETED');
  });
});
