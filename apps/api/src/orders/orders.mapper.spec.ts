import { dispatchBoardResponseSchema } from '@rms/api-contract';

import { kitchenStages, toDispatchBoard } from './orders.mapper';
import type { DispatchBoardRecord, DispatchTicketRecord } from './orders.repository';

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 24, 12, minute));
const SECTION = { id: uuid(900), name: 'Rooftop' };

/** One Dal Makhani on ticket `kot`, started and cooking unless overridden. */
function dish(kot: number, overrides: Record<string, unknown> = {}) {
  return {
    id: uuid(kot + 1000),
    orderItemId: uuid(kot + 2000),
    quantity: 1,
    voidedQuantity: 0,
    readyQuantity: 0,
    servedQuantity: 0,
    servingGroup: 1,
    calledAt: at(0),
    readyAt: null,
    status: 'PREPARING',
    componentMenuItemId: null,
    nameSnapshot: 'Dal Makhani',
    instructionsSnapshot: null,
    stockUsageIssue: null,
    voids: [],
    coveredBy: [],
    orderItem: { menuItemId: uuid(3000), specialInstructions: null, variantName: null },
    ...overrides,
  };
}

function ticket(id: number, order: number, overrides: Record<string, unknown> = {}) {
  const status = overrides.status ?? 'READY';
  return {
    id: uuid(id),
    orderId: uuid(order),
    kotNumber: `KOT-${String(id).padStart(6, '0')}`,
    destination: 'KITCHEN',
    status: 'READY',
    createdAt: at(0),
    updatedAt: at(30),
    readyAt: at(10),
    items: [dish(id, status === 'READY' ? { readyQuantity: 1 } : { status })],
    order: {
      table: {
        id: uuid(order + 500),
        tableNumber: String(order),
        mergedTables: [],
        section: SECTION,
        captain: { name: 'Arjun Mehta' },
      },
    },
    ...overrides,
  } as unknown as DispatchTicketRecord;
}

function board(tickets: DispatchTicketRecord[]) {
  const record: DispatchBoardRecord = {
    settings: { dispatchKitchenEnabled: true, dispatchBarEnabled: true },
    sections: [SECTION],
    tickets,
  };
  // Parsing proves the response matches the strict contract the web app checks.
  return dispatchBoardResponseSchema.parse(toDispatchBoard(record));
}

describe('toDispatchBoard (REST-180)', () => {
  it('puts the ready tickets of one order on one slip, kitchen before bar', () => {
    const { ready } = board([
      ticket(1, 12, { destination: 'BAR', readyAt: at(5) }),
      ticket(2, 12, { readyAt: at(8), createdAt: at(1) }),
    ]);
    expect(ready).toHaveLength(1);
    expect(ready[0]).toMatchObject({
      orderId: uuid(12),
      captainName: 'Arjun',
      readySince: at(5).toISOString(),
      table: { tableNumber: '12', section: SECTION },
    });
    expect(ready[0]?.tickets.map(({ destination }) => destination)).toEqual(['KITCHEN', 'BAR']);
  });

  it('lists the longest-waiting order first', () => {
    const { ready } = board([
      ticket(1, 3, { readyAt: at(20) }),
      ticket(2, 4, { readyAt: at(2), createdAt: at(1) }),
    ]);
    expect(ready.map(({ table }) => table.tableNumber)).toEqual(['4', '3']);
  });

  it('uses the last change for tickets without a ready time', () => {
    expect(board([ticket(1, 3, { readyAt: null })]).ready[0]?.readySince).toBe(
      at(30).toISOString(),
    );
  });

  it('lists tickets that are not ready as cooking, oldest first', () => {
    const { ready, cooking } = board([
      ticket(1, 3, { status: 'PREPARING', items: [dish(1, { calledAt: at(4) })] }),
      ticket(2, 4, {
        status: 'PENDING',
        items: [dish(2, { status: 'PENDING', calledAt: at(1) })],
      }),
    ]);
    expect(ready).toEqual([]);
    expect(cooking.map(({ status, sentAt }) => [status, sentAt])).toEqual([
      ['PENDING', at(1).toISOString()],
      ['PREPARING', at(4).toISOString()],
    ]);
  });

  it('shows only what is ready and not yet sent, and how much is still cooking (REST-182)', () => {
    const { ready, cooking } = board([
      ticket(1, 12, {
        status: 'PREPARING',
        items: [
          dish(1, { quantity: 6, voidedQuantity: 1, readyQuantity: 3, servedQuantity: 1 }),
          dish(2, { quantity: 1, readyQuantity: 1, servedQuantity: 1 }),
          dish(3),
          dish(4, { servingGroup: 2, status: 'PENDING', calledAt: null }),
        ],
      }),
    ]);
    expect(ready[0]?.tickets[0]?.items).toEqual([
      expect.objectContaining({ kotItemId: uuid(1001), quantity: 2, totalQuantity: 5 }),
    ]);
    expect(ready[0]?.cookingCount).toBe(2);
    expect(cooking).toHaveLength(1);
  });

  it('does not list a ticket that only waits for the captain', () => {
    const waiting = dish(1, { status: 'PENDING', calledAt: null, servingGroup: 2 });
    expect(board([ticket(1, 3, { status: 'PENDING', items: [waiting] })])).toMatchObject({
      ready: [],
      cooking: [],
    });
  });
});

describe('kitchenStages', () => {
  const part = (overrides: Record<string, unknown>) =>
    ({
      quantity: 6,
      voidedQuantity: 0,
      readyQuantity: 0,
      servedQuantity: 0,
      status: 'PREPARING',
      componentMenuItemId: null,
      ...overrides,
    }) as never;

  it('splits a line by quantity', () => {
    expect(kitchenStages([part({ readyQuantity: 4, servedQuantity: 1 })], null)).toEqual([
      { status: 'PREPARING', quantity: 2 },
      { status: 'READY', quantity: 3 },
      { status: 'COMPLETED', quantity: 1 },
    ]);
  });

  it('keeps a half-ready combo unit at its earlier stage', () => {
    const naan = uuid(1);
    const selection = {
      version: 1,
      basePrice: '100.00',
      unitPrice: '100.00',
      variant: null,
      modifiers: [],
      components: [{ menuItemId: naan, name: 'Naan', itemType: 'FOOD', quantity: 2 }],
    };
    const item = part({ quantity: 4, readyQuantity: 3, componentMenuItemId: naan });
    expect(kitchenStages([item], selection)).toEqual([
      { status: 'PREPARING', quantity: 1 },
      { status: 'READY', quantity: 1 },
    ]);
  });
});
