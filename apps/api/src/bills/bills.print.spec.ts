import { ConflictException } from '@nestjs/common';

import type { Actor } from '../common/auth/authenticated-request';
import type { RateLimitService } from '../common/rate-limit/rate-limit.service';
import type { EmailService } from '../email/email.service';
import type { LossFlagService } from '../loss/loss-flag.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { BillApprovalService } from './bill-approval.service';
import type { BillsRepository } from './bills.repository';
import { BillsService } from './bills.service';

const actor = { userId: 'u1', restaurantId: 'r1' } as unknown as Actor;
type BillState = { status: 'OPEN' | 'PAID' | 'CANCELLED'; paidPrintCount: number };

function setup(reads: BillState[], claims: Array<number | null> = []) {
  const find = jest.fn();
  for (const read of reads) find.mockResolvedValueOnce({ id: 'b1', ...read });
  const claimPaidPrint = jest.fn();
  for (const claim of claims) claimPaidPrint.mockResolvedValueOnce(claim);
  const recordEvent = jest.fn().mockResolvedValue(undefined);
  const approve = jest.fn().mockResolvedValue('m1');
  const service = new BillsService(
    { find, claimPaidPrint, recordEvent } as unknown as BillsRepository,
    {} as QrRealtimePublisher,
    {} as LossFlagService,
    {} as WhatsAppService,
    {} as WhatsAppSettingsRepository,
    { approve } as unknown as BillApprovalService,
    {} as RateLimitService,
    {} as EmailService,
  );
  return { service, claimPaidPrint, recordEvent, approve };
}

describe('BillsService.recordPrint (REST-134)', () => {
  it('logs proforma prints with no gate', async () => {
    const ctx = setup([{ status: 'OPEN', paidPrintCount: 0 }]);
    await expect(ctx.service.recordPrint(actor, 'b1', { channel: 'A4' })).resolves.toEqual({
      copy: 'PROFORMA',
      printCount: 0,
    });
    expect(ctx.approve).not.toHaveBeenCalled();
    expect(ctx.claimPaidPrint).not.toHaveBeenCalled();
    expect(ctx.recordEvent).toHaveBeenCalledWith('r1', 'b1', {
      kind: 'PRINTED',
      actorId: 'u1',
      data: { channel: 'A4', copy: 'PROFORMA' },
    });
  });

  it('prints the first paid copy as the ORIGINAL without approval', async () => {
    const ctx = setup([{ status: 'PAID', paidPrintCount: 0 }], [1]);
    await expect(
      ctx.service.recordPrint(actor, 'b1', { channel: 'THERMAL_BROWSER' }),
    ).resolves.toEqual({ copy: 'ORIGINAL', printCount: 1 });
    expect(ctx.approve).not.toHaveBeenCalled();
    expect(ctx.recordEvent).toHaveBeenCalledWith('r1', 'b1', {
      kind: 'PRINTED',
      actorId: 'u1',
      approvedById: null,
      data: { channel: 'THERMAL_BROWSER', copy: 'ORIGINAL', printNumber: 1 },
    });
  });

  it('gates a reprint and logs it as a DUPLICATE', async () => {
    const ctx = setup([{ status: 'PAID', paidPrintCount: 1 }], [2]);
    await expect(ctx.service.recordPrint(actor, 'b1', { channel: 'A4' })).resolves.toEqual({
      copy: 'DUPLICATE',
      printCount: 2,
    });
    expect(ctx.approve).toHaveBeenCalledWith(actor, undefined, 'bill:reprint');
    expect(ctx.recordEvent).toHaveBeenCalledWith('r1', 'b1', {
      kind: 'REPRINTED',
      actorId: 'u1',
      approvedById: 'm1',
      data: { channel: 'A4', copy: 'DUPLICATE', printNumber: 2 },
    });
  });

  it('re-reads and gates the print that lost a race for the original', async () => {
    const ctx = setup(
      [
        { status: 'PAID', paidPrintCount: 0 },
        { status: 'PAID', paidPrintCount: 1 },
      ],
      [null, 2],
    );
    await expect(ctx.service.recordPrint(actor, 'b1', { channel: 'A4' })).resolves.toEqual({
      copy: 'DUPLICATE',
      printCount: 2,
    });
    expect(ctx.approve).toHaveBeenCalledTimes(1);
    expect(ctx.claimPaidPrint).toHaveBeenLastCalledWith('r1', 'b1', 1);
  });

  it('refuses cancelled bills with 409', async () => {
    const ctx = setup([{ status: 'CANCELLED', paidPrintCount: 0 }]);
    await expect(ctx.service.recordPrint(actor, 'b1', { channel: 'A4' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('records no approver when the actor approved themselves', async () => {
    const ctx = setup([{ status: 'PAID', paidPrintCount: 1 }], [2]);
    ctx.approve.mockResolvedValueOnce('u1');
    await ctx.service.recordPrint(actor, 'b1', { channel: 'A4' });
    expect(ctx.recordEvent).toHaveBeenCalledWith(
      'r1',
      'b1',
      expect.objectContaining({ approvedById: null }),
    );
  });
});
