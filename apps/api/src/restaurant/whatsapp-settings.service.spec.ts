import { NotFoundException } from '@nestjs/common';

import type { Actor } from '../common/auth/authenticated-request';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { WhatsAppSettingsRepository } from './whatsapp-settings.repository';
import { WhatsAppSettingsService } from './whatsapp-settings.service';

const actor = { userId: 'u1', restaurantId: 'r1' } as Actor;

function setup({ sendingAvailable = true } = {}) {
  let record: { waGuestReceiptsEnabled: boolean } | null = { waGuestReceiptsEnabled: false };
  const repo = {
    findByRestaurant: jest.fn(async () => record),
    findRestaurantName: jest.fn().mockResolvedValue({ name: 'Spice Garden' }),
    update: jest.fn(async (_id: string, data: { waGuestReceiptsEnabled: boolean }) => {
      record = { ...record, ...data };
      return record;
    }),
  };
  const whatsApp = {
    sendingAvailable,
    sendTestMessage: jest.fn().mockResolvedValue('wamid.test'),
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

  it('sends a test receipt with the restaurant name', async () => {
    const ctx = setup();
    await expect(ctx.service.sendTestMessage(actor, { toPhone: '+919876543210' })).resolves.toEqual(
      { messageId: 'wamid.test' },
    );
    expect(ctx.whatsApp.sendTestMessage).toHaveBeenCalledWith({
      toPhone: '+919876543210',
      restaurantName: 'Spice Garden',
    });
  });

  it('404s for an unknown restaurant', async () => {
    const ctx = setup();
    ctx.clear();
    await expect(ctx.service.getSettings(actor)).rejects.toBeInstanceOf(NotFoundException);
  });
});
