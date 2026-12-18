import { NotFoundException } from '@nestjs/common';

import type { Actor } from '../common/auth/authenticated-request';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { WhatsAppSettingsRepository } from './whatsapp-settings.repository';
import { WhatsAppSettingsService } from './whatsapp-settings.service';

const actor = { userId: 'u1', restaurantId: 'r1' } as Actor;

function setup({ sendingAvailable = true } = {}) {
  type Record = { waGuestReceiptsEnabled: boolean; waDayClosingSummaryEnabled: boolean };
  let record: Record | null = {
    waGuestReceiptsEnabled: false,
    waDayClosingSummaryEnabled: false,
  };
  const repo = {
    findByRestaurant: jest.fn(async () => record),
    findRestaurantName: jest.fn().mockResolvedValue({ name: 'Spice Garden' }),
    update: jest.fn(async (_id: string, data: Partial<Record>) => {
      record = { ...record!, ...data };
      return record;
    }),
  };
  const whatsApp = {
    sendingAvailable,
    sendTestMessage: jest
      .fn()
      .mockResolvedValue({ metaMessageId: 'wamid.test', templateName: 'restro_bill_receipt' }),
  };
  const service = new WhatsAppSettingsService(
    repo as unknown as WhatsAppSettingsRepository,
    whatsApp as unknown as WhatsAppService,
  );
  return { service, repo, whatsApp, clear: () => (record = null) };
}

describe('WhatsAppSettingsService', () => {
  it('reports the receipts switch and whether Restro can send', async () => {
    await expect(setup().service.getSettings(actor)).resolves.toEqual({
      guestReceiptsEnabled: false,
      dayClosingSummaryEnabled: false,
      sendingAvailable: true,
    });
    await expect(
      setup({ sendingAvailable: false }).service.getSettings(actor),
    ).resolves.toMatchObject({ sendingAvailable: false });
  });

  it('turns guest receipts on', async () => {
    const ctx = setup();
    const result = await ctx.service.updateSettings(actor, { guestReceiptsEnabled: true });
    expect(ctx.repo.update).toHaveBeenCalledWith('r1', { waGuestReceiptsEnabled: true });
    expect(result.guestReceiptsEnabled).toBe(true);
  });

  it('turns the day-closing summary on without touching guest receipts', async () => {
    const ctx = setup();
    const result = await ctx.service.updateSettings(actor, { dayClosingSummaryEnabled: true });
    expect(ctx.repo.update).toHaveBeenCalledWith('r1', { waDayClosingSummaryEnabled: true });
    expect(result).toMatchObject({ dayClosingSummaryEnabled: true, guestReceiptsEnabled: false });
  });

  it('sends a test receipt with the restaurant name', async () => {
    const ctx = setup();
    await expect(ctx.service.sendTestMessage(actor, { toPhone: '+919876543210' })).resolves.toEqual(
      { messageId: 'wamid.test', pdfAttached: true },
    );
    expect(ctx.whatsApp.sendTestMessage).toHaveBeenCalledWith({
      toPhone: '+919876543210',
      restaurantName: 'Spice Garden',
      pdf: { bytes: expect.any(Buffer), filename: 'Receipt-INV-0000-000000.pdf' },
    });
    const { pdf } = ctx.whatsApp.sendTestMessage.mock.calls[0][0];
    expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('404s for an unknown restaurant', async () => {
    const ctx = setup();
    ctx.clear();
    await expect(ctx.service.getSettings(actor)).rejects.toBeInstanceOf(NotFoundException);
  });
});
