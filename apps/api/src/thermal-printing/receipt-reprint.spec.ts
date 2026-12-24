import { ForbiddenException } from '@nestjs/common';
import { reprintBanner } from '@rms/api-contract';

import type { BillsService } from '../bills/bills.service';
import type { Actor } from '../common/auth/authenticated-request';
import type { DayClosingService } from '../day-closing/day-closing.service';
import type { ThermalPrintConnectorService } from './thermal-print-connector.service';
import type { ThermalPrintingRepository } from './thermal-printing.repository';
import { ThermalPrintingService } from './thermal-printing.service';

const actor = { userId: 'u1', restaurantId: 'r1' } as unknown as Actor;
const request = { transport: 'network' as const, paper: '80' as const, copy: true };

function setup(recordPrint: jest.Mock) {
  const service = new ThermalPrintingService(
    { recordPrint } as unknown as BillsService,
    {} as DayClosingService,
    {} as ThermalPrintConnectorService,
    {} as ThermalPrintingRepository,
  );
  const load = jest.fn().mockResolvedValue({
    job: { title: 'Bill B-1', lines: ['Spice Garden', 'Total 500.00'], destination: 'RECEIPT' },
    settings: {},
  });
  const deliver = jest.fn().mockResolvedValue({ message: 'Sent to the printer' });
  Object.assign(service, { load, deliver });
  return { service, load, deliver };
}

describe('reprintBanner', () => {
  it('marks only duplicates, with the reprint number', () => {
    expect(reprintBanner({ copy: 'DUPLICATE', printCount: 3 })).toEqual([
      '*** DUPLICATE / REPRINT ***',
      'Reprint no. 2',
    ]);
    expect(reprintBanner({ copy: 'ORIGINAL', printCount: 1 })).toEqual([]);
    expect(reprintBanner({ copy: 'PROFORMA', printCount: 0 })).toEqual([]);
  });
});

describe('ThermalPrintingService.print receipt (REST-134)', () => {
  it('records the print first and prepends the DUPLICATE banner', async () => {
    const recordPrint = jest.fn().mockResolvedValue({ copy: 'DUPLICATE', printCount: 2 });
    const { service, deliver } = setup(recordPrint);
    const approval = { email: 'manager@example.com', pin: '2468' };
    await service.print(actor, 'receipt', 'b1', { ...request, approval });
    expect(recordPrint).toHaveBeenCalledWith(actor, 'b1', { channel: 'THERMAL_DIRECT', approval });
    const [, job, sentRequest] = deliver.mock.calls[0] as [
      string,
      { lines: string[] },
      { copy: boolean },
    ];
    expect(job.lines).toEqual([
      '*** DUPLICATE / REPRINT ***',
      'Reprint no. 1',
      'Spice Garden',
      'Total 500.00',
    ]);
    // The client's copy flag is ignored for receipts.
    expect(sentRequest.copy).toBe(false);
  });

  it('dispatches nothing when the reprint is refused', async () => {
    const recordPrint = jest.fn().mockRejectedValue(new ForbiddenException('APPROVAL_REQUIRED'));
    const { service, deliver, load } = setup(recordPrint);
    await expect(service.print(actor, 'receipt', 'b1', request)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(load).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  });
});
