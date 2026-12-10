import type { ConfigService } from '@nestjs/config';

import { WhatsAppService } from './whatsapp.service';
import { WA_TEMPLATE, type WhatsAppAdapter, WhatsAppDeliveryError } from './whatsapp.types';

const platform = { WA_PLATFORM_PHONE_NUMBER_ID: 'pn-restro', WA_PLATFORM_ACCESS_TOKEN: 'tok' };

function setup(env: Record<string, string> = { ...platform, WA_PROVIDER: 'meta' }) {
  const adapter = { send: jest.fn().mockResolvedValue({ metaMessageId: 'wamid.1' }) };
  const service = new WhatsAppService(
    adapter as unknown as WhatsAppAdapter,
    { get: (k: string) => env[k] } as unknown as ConfigService,
  );
  return { service, adapter };
}

const receipt = {
  restaurantId: 'r1',
  restaurantName: 'Spice Garden',
  guestPhone: '+919876543210',
  guestName: 'Guest',
  billNumber: 'B-1',
  amount: '500.00',
  paymentMethod: 'UPI',
  dateTime: '10 Dec 2026, 1:00 pm',
  guestReceiptsEnabled: true,
};

describe('WhatsAppService.sendBillPaidReceipt', () => {
  it("sends the receipt from Restro's number with the restaurant's name", async () => {
    const ctx = setup();
    await expect(ctx.service.sendBillPaidReceipt(receipt)).resolves.toEqual({
      metaMessageId: 'wamid.1',
      senderReason: null,
    });
    expect(ctx.adapter.send).toHaveBeenCalledWith(
      expect.objectContaining({
        template: WA_TEMPLATE.BILL_PAID_FALLBACK,
        phoneNumberId: 'pn-restro',
        accessToken: 'tok',
        variables: expect.objectContaining({ restaurantName: 'Spice Garden' }),
      }),
    );
  });

  it('sends nothing when the restaurant turned receipts off', async () => {
    const ctx = setup();
    const result = await ctx.service.sendBillPaidReceipt({
      ...receipt,
      guestReceiptsEnabled: false,
    });
    expect(result).toEqual({ metaMessageId: null, senderReason: 'Guest receipts disabled' });
    expect(ctx.adapter.send).not.toHaveBeenCalled();
  });

  it("explains a skipped receipt when Restro's number isn't configured", async () => {
    const ctx = setup({ WA_PROVIDER: 'meta' });
    const result = await ctx.service.sendBillPaidReceipt(receipt);
    expect(result.metaMessageId).toBeNull();
    expect(result.senderReason).toMatch(/isn't set up/);
    expect(ctx.service.sendingAvailable).toBe(false);
  });
});

describe('WhatsAppService.sendTestMessage', () => {
  it("sends a sample receipt from Restro's number", async () => {
    const ctx = setup();
    await expect(
      ctx.service.sendTestMessage({ toPhone: '+919876543210', restaurantName: 'Spice Garden' }),
    ).resolves.toBe('wamid.1');
    expect(ctx.adapter.send).toHaveBeenCalledWith(
      expect.objectContaining({
        template: WA_TEMPLATE.BILL_PAID_FALLBACK,
        phoneNumberId: 'pn-restro',
      }),
    );
  });

  it('fails clearly when nothing is configured', async () => {
    const ctx = setup({ WA_PROVIDER: 'meta' });
    await expect(
      ctx.service.sendTestMessage({ toPhone: '+919876543210', restaurantName: 'X' }),
    ).rejects.toBeInstanceOf(WhatsAppDeliveryError);
  });
});
