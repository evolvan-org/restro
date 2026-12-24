import { dispatchBoardResponseSchema } from '@rms/api-contract';

import { toDispatchBoard } from './orders.mapper';
import type { DispatchBoardRecord, DispatchTicketRecord } from './orders.repository';

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 24, 12, minute));
const SECTION = { id: uuid(900), name: 'Rooftop' };

function ticket(id: number, order: number, overrides: Record<string, unknown> = {}) {
  return {
    id: uuid(id),
    orderId: uuid(order),
    kotNumber: `KOT-${String(id).padStart(6, '0')}`,
    destination: 'KITCHEN',
    status: 'READY',
    createdAt: at(0),
    updatedAt: at(30),
    readyAt: at(10),
    items: [],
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
      ticket(1, 3, { status: 'PREPARING', createdAt: at(4) }),
      ticket(2, 4, { status: 'PENDING', createdAt: at(1) }),
    ]);
    expect(ready).toEqual([]);
    expect(cooking.map(({ status, sentAt }) => [status, sentAt])).toEqual([
      ['PENDING', at(1).toISOString()],
      ['PREPARING', at(4).toISOString()],
    ]);
  });
});
