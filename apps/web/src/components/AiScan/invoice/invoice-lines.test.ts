import type { AiJob, InvoiceScanLine } from '@rms/api-contract';

import { invoiceFromScan } from './invoice-lines';

const job: AiJob = {
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'INVOICE_SCAN',
  status: 'SUCCEEDED',
  context: 'POST_ONBOARDING',
  pagesTotal: 1,
  pagesDone: 1,
  itemCount: 1,
  errorCode: null,
  pages: [],
  invoiceHeader: null,
  droppedRows: 0,
  imagesAvailable: true,
  createdAt: '2026-12-30T06:44:30.000Z',
  finishedAt: '2026-12-30T06:45:04.000Z',
};

function read(line: Partial<InvoiceScanLine>): { quantity?: string; unit?: string; cost?: string } {
  const data: InvoiceScanLine = {
    rawText: '',
    description: 'Paneer',
    hsn: null,
    quantity: '1',
    packSize: null,
    packUnit: null,
    unitRate: null,
    amount: '0',
    batchNumber: null,
    expiryDate: null,
    confidence: 100,
    source: null,
    ...line,
  };
  const [result] = invoiceFromScan(
    'invoice',
    job,
    [{ seq: 0, page: 1, confidence: 100, data }],
    [],
  ).lines;
  return { quantity: result?.baseQuantity, unit: result?.baseUnit, cost: result?.unitCost };
}

describe('invoiceFromScan quantities', () => {
  it.each([
    ['kg', 'Paneer 0406 3 kg 430.00 1290.00', '3', 'KG', '1290', '3000', 'G', '0.43'],
    ['litres', 'Cream 0401 2 ltr 260.00 520.00', '2', 'L', '520', '2000', 'ML', '0.26'],
    ['no unit read', 'Paneer 2.5 kg 400.00 1000.00', '2.50', null, '1000', '2500', 'G', '0.4'],
  ] as const)(
    'does not multiply loose goods by their own quantity (%s)',
    (_name, rawText, quantity, packUnit, amount, base, unit, cost) => {
      expect(read({ rawText, quantity, packUnit, amount })).toEqual({ quantity: base, unit, cost });
    },
  );

  it('multiplies packs, whether the scan read the pack size or only the printed line has it', () => {
    const packs = { rawText: 'AMUL PANEER 1KG x5', quantity: '5', amount: '2090' };
    const expected = { quantity: '5000', unit: 'G', cost: '0.418' };
    expect(read({ ...packs, packSize: '1', packUnit: 'KG' })).toEqual(expected);
    expect(read(packs)).toEqual(expected);
    expect(
      read({ rawText: 'BUTTER 500G x4', quantity: '4', packUnit: 'G', amount: '1160' }),
    ).toEqual({ quantity: '2000', unit: 'G', cost: '0.58' });
  });

  it('trusts a pack size the scan read, even when it equals the quantity', () => {
    expect(
      read({
        rawText: 'PANEER 5KG x5',
        quantity: '5',
        packSize: '5',
        packUnit: 'KG',
        amount: '10000',
      }),
    ).toEqual({ quantity: '25000', unit: 'G', cost: '0.4' });
  });
});
