import type { ItemVoid } from '@rms/api-contract';

import { voidSlip } from './thermal-printing.service';

describe('voidSlip', () => {
  it('names the ticket, table, voided lines, reason and who voided them', () => {
    const entry = {
      kotNumber: 'KOT-000104',
      tableNumber: 'T4',
      quantity: 1,
      itemName: 'Paneer Tikka',
      reason: 'Guest changed mind',
      voidedBy: { id: 'u1', name: 'Meera Manager' },
      voidedAt: '2026-12-01T08:11:00.000Z',
    } as ItemVoid;
    expect(voidSlip([entry])).toEqual({
      title: '*** VOID *** KOT-000104',
      lines: [
        'Table T4',
        'VOID 1 x Paneer Tikka',
        'Reason: Guest changed mind',
        'By Meera Manager',
        '2026-12-01T08:11:00.000Z',
      ],
    });
  });
});
