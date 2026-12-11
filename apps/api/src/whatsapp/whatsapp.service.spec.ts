import type { ConfigService } from '@nestjs/config';

import { WhatsAppService } from './whatsapp.service';
import {
  META_TEMPLATE_MISSING,
  WA_TEMPLATE,
  type WhatsAppAdapter,
  WhatsAppDeliveryError,
} from './whatsapp.types';

const platform = { WA_PLATFORM_PHONE_NUMBER_ID: 'pn-restro', WA_PLATFORM_ACCESS_TOKEN: 'tok' };

function setup(env: Record<string, string> = { ...platform, WA_PROVIDER: 'meta' }) {
  const adapter = {
    send: jest.fn().mockResolvedValue({ metaMessageId: 'wamid.1' }),
    uploadMedia: jest.fn().mockResolvedValue({ mediaId: 'media-1' }),
  };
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
const pdf = { bytes: Buffer.from('%PDF-1.3'), filename: 'Receipt-B-1.pdf' };

describe('WhatsAppService.sendBillPaidReceipt', () => {
  it("sends the receipt from Restro's number with the restaurant's name", async () => {
    const ctx = setup();
    await expect(ctx.service.sendBillPaidReceipt(receipt)).resolves.toEqual({
      metaMessageId: 'wamid.1',
      senderReason: null,
      templateName: WA_TEMPLATE.BILL_PAID_FALLBACK,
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
    expect(result).toMatchObject({ metaMessageId: null, senderReason: 'Guest receipts disabled' });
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

describe('WhatsAppService.sendBillPaidReceipt with a PDF', () => {
  it('uploads the PDF and sends it as the receipt template document', async () => {
    const ctx = setup();
    const result = await ctx.service.sendBillPaidReceipt({ ...receipt, pdf });
    expect(result.templateName).toBe(WA_TEMPLATE.BILL_RECEIPT);
    expect(ctx.adapter.uploadMedia).toHaveBeenCalledWith(
      expect.objectContaining({ filename: 'Receipt-B-1.pdf', mimeType: 'application/pdf' }),
    );
    expect(ctx.adapter.send).toHaveBeenCalledTimes(1);
    expect(ctx.adapter.send).toHaveBeenCalledWith(
      expect.objectContaining({
        template: WA_TEMPLATE.BILL_RECEIPT,
        variables: expect.objectContaining({
          document: { mediaId: 'media-1', filename: 'Receipt-B-1.pdf' },
        }),
      }),
    );
  });

  it('falls back to the text receipt while the PDF template is not approved', async () => {
    const ctx = setup();
    ctx.adapter.send
      .mockRejectedValueOnce(new WhatsAppDeliveryError(404, META_TEMPLATE_MISSING))
      .mockResolvedValueOnce({ metaMessageId: 'wamid.2' });
    const result = await ctx.service.sendBillPaidReceipt({ ...receipt, pdf });
    expect(result).toEqual({
      metaMessageId: 'wamid.2',
      senderReason: null,
      templateName: WA_TEMPLATE.BILL_PAID_FALLBACK,
    });
    expect(ctx.adapter.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ template: WA_TEMPLATE.BILL_PAID_FALLBACK }),
    );
  });

  it('falls back to the text receipt when the upload fails', async () => {
    const ctx = setup();
    ctx.adapter.uploadMedia.mockRejectedValueOnce(new WhatsAppDeliveryError(500));
    const result = await ctx.service.sendBillPaidReceipt({ ...receipt, pdf });
    expect(result.templateName).toBe(WA_TEMPLATE.BILL_PAID_FALLBACK);
    expect(result.metaMessageId).toBe('wamid.1');
  });

  it('gives each QR payer their own idempotency key', async () => {
    const ctx = setup();
    await ctx.service.sendBillPaidReceipt({ ...receipt, pdf, idempotencySuffix: '919876543210' });
    expect(ctx.adapter.send).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'bill_receipt_r1_B-1_919876543210' }),
    );
  });
});

describe('WhatsAppService.sendTestMessage', () => {
  it("sends a sample receipt from Restro's number", async () => {
    const ctx = setup();
    await expect(
      ctx.service.sendTestMessage({ toPhone: '+919876543210', restaurantName: 'Spice Garden' }),
    ).resolves.toEqual({ metaMessageId: 'wamid.1', templateName: WA_TEMPLATE.BILL_PAID_FALLBACK });
    expect(ctx.adapter.send).toHaveBeenCalledWith(
      expect.objectContaining({
        template: WA_TEMPLATE.BILL_PAID_FALLBACK,
        phoneNumberId: 'pn-restro',
      }),
    );
  });

  it('sends the sample PDF, and the text receipt only when the template is missing', async () => {
    const ctx = setup();
    await expect(
      ctx.service.sendTestMessage({ toPhone: '+919876543210', restaurantName: 'X', pdf }),
    ).resolves.toMatchObject({ templateName: WA_TEMPLATE.BILL_RECEIPT });

    ctx.adapter.send.mockRejectedValueOnce(new WhatsAppDeliveryError(404, META_TEMPLATE_MISSING));
    await expect(
      ctx.service.sendTestMessage({ toPhone: '+919876543210', restaurantName: 'X', pdf }),
    ).resolves.toMatchObject({ templateName: WA_TEMPLATE.BILL_PAID_FALLBACK });

    ctx.adapter.send.mockRejectedValueOnce(new WhatsAppDeliveryError(400, '131026'));
    await expect(
      ctx.service.sendTestMessage({ toPhone: '+919876543210', restaurantName: 'X', pdf }),
    ).rejects.toBeInstanceOf(WhatsAppDeliveryError);
  });

  it('fails clearly when nothing is configured', async () => {
    const ctx = setup({ WA_PROVIDER: 'meta' });
    await expect(
      ctx.service.sendTestMessage({ toPhone: '+919876543210', restaurantName: 'X' }),
    ).rejects.toBeInstanceOf(WhatsAppDeliveryError);
  });
});
