import { allocateVoid, type AllocationKotItem, VoidAllocationError } from './void-allocation';

const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 1, 12, minute));

function kotItem(
  id: string,
  status: AllocationKotItem['status'],
  quantity: number,
  extra: Partial<AllocationKotItem> = {},
): AllocationKotItem {
  return {
    id,
    kotId: `kot-${id}`,
    status,
    quantity,
    voidedQuantity: 0,
    // A line at READY or COMPLETED has all its units there unless a test says otherwise.
    readyQuantity: status === 'READY' || status === 'COMPLETED' ? quantity : 0,
    servedQuantity: status === 'COMPLETED' ? quantity : 0,
    componentMenuItemId: null,
    createdAt: at(0),
    ...extra,
  };
}

const plain = { components: [] as { menuItemId: string; quantity: number }[] };

describe('allocateVoid', () => {
  it('takes unsent units first, then pending, then started ones', () => {
    const allocation = allocateVoid(
      { ...plain, quantity: 6, voidedQuantity: 0, sentQuantity: 5 },
      [kotItem('ready', 'READY', 2, { createdAt: at(1) }), kotItem('pending', 'PENDING', 3)],
      { quantity: 5 },
    );
    expect(allocation).toMatchObject({ units: 5, unsentUnits: 1, sentUnits: 4, startedUnits: 1 });
    expect(allocation.parts).toEqual([
      { kotItemId: 'pending', kotId: 'kot-pending', status: 'PENDING', quantity: 3 },
      { kotItemId: 'ready', kotId: 'kot-ready', status: 'READY', quantity: 1 },
    ]);
    expect(allocation.touchesStartedTicket).toBe(true);
  });

  it('voids only pending units without needing void-sent', () => {
    const allocation = allocateVoid(
      { ...plain, quantity: 2, voidedQuantity: 0, sentQuantity: 2 },
      [kotItem('a', 'PENDING', 2)],
      {},
    );
    expect(allocation).toMatchObject({
      units: 2,
      sentUnits: 2,
      touchesStartedTicket: false,
      startedUnits: 0,
    });
  });

  it('defaults to every active unit and skips what was voided before', () => {
    const allocation = allocateVoid(
      { ...plain, quantity: 3, voidedQuantity: 1, sentQuantity: 3 },
      [kotItem('a', 'PREPARING', 3, { voidedQuantity: 1 })],
      {},
    );
    expect(allocation.units).toBe(2);
    expect(allocation.parts).toEqual([
      { kotItemId: 'a', kotId: 'kot-a', status: 'PREPARING', quantity: 2 },
    ]);
  });

  it('splits a partly ready line, cooking units before ready and served ones (REST-182)', () => {
    const naan = kotItem('naan', 'PREPARING', 6, { readyQuantity: 4, servedQuantity: 3 });
    const line = { ...plain, quantity: 6, voidedQuantity: 0, sentQuantity: 6 };
    const parts = [
      { kotItemId: 'naan', kotId: 'kot-naan', status: 'PREPARING', quantity: 2 },
      { kotItemId: 'naan', kotId: 'kot-naan', status: 'READY', quantity: 1 },
      { kotItemId: 'naan', kotId: 'kot-naan', status: 'COMPLETED', quantity: 1 },
    ];
    expect(allocateVoid(line, [naan], { quantity: 4 })).toMatchObject({ parts, startedUnits: 4 });
    expect(allocateVoid(line, [naan], { quantity: 4, kotItemId: 'naan' }).parts).toEqual(parts);
  });

  it('takes a waiting dish without touching the started one on the same ticket', () => {
    const allocation = allocateVoid(
      { ...plain, quantity: 2, voidedQuantity: 0, sentQuantity: 2 },
      [kotItem('started', 'PREPARING', 1), kotItem('waiting', 'PENDING', 1)],
      { quantity: 1 },
    );
    expect(allocation.parts.map(({ kotItemId }) => kotItemId)).toEqual(['waiting']);
    expect(allocation.touchesStartedTicket).toBe(false);
  });

  it('voids from one KOT line when asked', () => {
    const allocation = allocateVoid(
      { ...plain, quantity: 4, voidedQuantity: 0, sentQuantity: 4 },
      [kotItem('a', 'PENDING', 2), kotItem('b', 'PREPARING', 2)],
      { kotItemId: 'b', quantity: 1 },
    );
    expect(allocation.parts).toEqual([
      { kotItemId: 'b', kotId: 'kot-b', status: 'PREPARING', quantity: 1 },
    ]);
  });

  it('voids each combo component at its own per-unit quantity', () => {
    const allocation = allocateVoid(
      {
        quantity: 2,
        voidedQuantity: 0,
        sentQuantity: 2,
        components: [
          { menuItemId: 'naan', quantity: 2 },
          { menuItemId: 'curry', quantity: 1 },
        ],
      },
      [
        kotItem('naan', 'PREPARING', 4, { componentMenuItemId: 'naan' }),
        kotItem('curry', 'PENDING', 2, { componentMenuItemId: 'curry' }),
      ],
      { quantity: 1 },
    );
    expect(allocation.parts).toEqual([
      { kotItemId: 'naan', kotId: 'kot-naan', status: 'PREPARING', quantity: 2 },
      { kotItemId: 'curry', kotId: 'kot-curry', status: 'PENDING', quantity: 1 },
    ]);
    // One combo unit voided; its naan was started, so the unit counts as started.
    expect(allocation.startedUnits).toBe(1);
  });

  it.each([
    [{ quantity: 4 }, 'TOO_MANY'],
    [{ kotItemId: 'missing' }, 'KOT_ITEM_NOT_ON_LINE'],
  ])('rejects %p with %s', (request, code) => {
    expect(() =>
      allocateVoid(
        { ...plain, quantity: 3, voidedQuantity: 0, sentQuantity: 3 },
        [kotItem('a', 'PENDING', 3)],
        request,
      ),
    ).toThrow(new VoidAllocationError(code as never));
  });

  it('rejects a KOT line target on a combo', () => {
    expect(() =>
      allocateVoid(
        {
          quantity: 1,
          voidedQuantity: 0,
          sentQuantity: 1,
          components: [{ menuItemId: 'x', quantity: 1 }],
        },
        [kotItem('a', 'PENDING', 1, { componentMenuItemId: 'x' })],
        { kotItemId: 'a' },
      ),
    ).toThrow(new VoidAllocationError('COMBO_NEEDS_LINE'));
  });

  it('rejects a line with nothing left to void', () => {
    expect(() =>
      allocateVoid({ ...plain, quantity: 2, voidedQuantity: 2, sentQuantity: 2 }, [], {}),
    ).toThrow(new VoidAllocationError('NOTHING_TO_VOID'));
  });
});
