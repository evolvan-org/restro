import type { BillInvoice, RecordPaymentResponse } from '@rms/api-contract';

import type { Actor } from '../common/auth/authenticated-request';
import type { LossFlagService } from '../loss/loss-flag.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { BillApprovalService } from './bill-approval.service';
import type { BillsRepository, ReceiptContacts } from './bills.repository';
import { BillsService } from './bills.service';
import { sampleReceiptInvoice } from './receipt-pdf';

const actor = { userId: 'u1', restaurantId: 'r1', role: 'RECEPTION' } as unknown as Actor;
const asha = { name: 'Asha', phone: '+919800000001', guestId: 'g-asha', email: null };
const ravi = { name: 'Ravi', phone: '+919800000002', guestId: 'g-ravi', email: null };
const noContacts: ReceiptContacts = { reservationGuest: null, qrPayers: [], qrGuests: [] };

function setup(contacts: ReceiptContacts, receiptsEnabled = true) {
  const repository = {
    receiptContacts: jest.fn().mockResolvedValue(contacts),
    linkOrderParty: jest.fn().mockResolvedValue(undefined),
  } as unknown as BillsRepository;
  const whatsApp = {
    sendingAvailable: true,
    sendBillPaidReceipt: jest.fn().mockResolvedValue({
      metaMessageId: 'wamid.1',
      senderReason: null,
      templateName: 'restro_bill_receipt',
    }),
  };
  const waRepo = {
    findByRestaurant: jest.fn().mockResolvedValue({ waGuestReceiptsEnabled: receiptsEnabled }),
    createMessage: jest.fn().mockResolvedValue({}),
  };
  const service = new BillsService(
    repository,
    { publish: jest.fn() } as unknown as QrRealtimePublisher,
    {} as LossFlagService,
    whatsApp as unknown as WhatsAppService,
    waRepo as unknown as WhatsAppSettingsRepository,
    {} as BillApprovalService,
  );
  const invoice: BillInvoice = sampleReceiptInvoice({
    name: 'Spice Garden',
    address: null,
    gstNumber: null,
  });
  jest.spyOn(service, 'invoice').mockResolvedValue(invoice);
  // The settlement itself is covered in bills.service.spec; here it just succeeds and clears the bill.
  const settle = jest.fn().mockResolvedValue({
    response: { bill: { status: 'PAID', table: { id: 't1' } } } as unknown as RecordPaymentResponse,
    closedSessions: [],
  });
  Object.assign(service, { settle });
  return { service, whatsApp, waRepo };
}

const pay = { paymentMethod: 'UPI' as const, amount: '500.00' };

describe('WhatsApp receipt after a cashier payment', () => {
  it("goes automatically to the reservation guest's number, with the PDF", async () => {
    const ctx = setup({ ...noContacts, reservationGuest: asha });
    await ctx.service.recordPayment(actor, 'b1', pay);
    expect(ctx.whatsApp.sendBillPaidReceipt).toHaveBeenCalledTimes(1);
    expect(ctx.whatsApp.sendBillPaidReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        guestPhone: asha.phone,
        guestName: 'Asha',
        amount: 'INR 500.00',
        paymentMethod: 'UPI',
        pdf: { bytes: expect.any(Buffer), filename: 'Receipt-INV-0000-000000.pdf' },
      }),
    );
    expect(ctx.waRepo.createMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        toPhone: asha.phone,
        templateName: 'restro_bill_receipt',
        status: 'QUEUED',
      }),
    );
  });

  it('uses the number the cashier typed instead', async () => {
    const ctx = setup({ ...noContacts, reservationGuest: asha });
    await ctx.service.recordPayment(actor, 'b1', { ...pay, waPhone: '+919811111111' });
    expect(ctx.whatsApp.sendBillPaidReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ guestPhone: '+919811111111', guestName: 'Guest' }),
    );
  });

  it('sends nothing when no number is known and none was typed', async () => {
    const ctx = setup(noContacts);
    await ctx.service.recordPayment(actor, 'b1', pay);
    expect(ctx.whatsApp.sendBillPaidReceipt).not.toHaveBeenCalled();
  });

  it('sends nothing for "Don\'t send", and records that', async () => {
    const ctx = setup({ ...noContacts, reservationGuest: asha });
    await ctx.service.recordPayment(actor, 'b1', { ...pay, waSendReceipt: false });
    expect(ctx.whatsApp.sendBillPaidReceipt).not.toHaveBeenCalled();
    expect(ctx.waRepo.createMessage).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'NOT_SENT' }),
    );
  });

  it('sends nothing when the restaurant switched receipts off', async () => {
    const ctx = setup({ ...noContacts, reservationGuest: asha }, false);
    await ctx.service.recordPayment(actor, 'b1', pay);
    expect(ctx.whatsApp.sendBillPaidReceipt).not.toHaveBeenCalled();
  });

  it('never fails the payment when sending throws', async () => {
    const ctx = setup({ ...noContacts, reservationGuest: asha });
    ctx.whatsApp.sendBillPaidReceipt.mockRejectedValueOnce(new Error('boom'));
    await expect(ctx.service.recordPayment(actor, 'b1', pay)).resolves.toBeDefined();
  });
});

describe('WhatsApp receipts after a QR table settles', () => {
  it('sends the receipt to each guest who paid a share', async () => {
    const ctx = setup({ ...noContacts, qrPayers: [ravi, asha], qrGuests: [asha, ravi] });
    await ctx.service.sendQrSettlementReceipts(actor, 'b1');
    expect(ctx.whatsApp.sendBillPaidReceipt).toHaveBeenCalledTimes(2);
    expect(ctx.whatsApp.sendBillPaidReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ guestPhone: ravi.phone, idempotencySuffix: '919800000002' }),
    );
    expect(ctx.whatsApp.sendBillPaidReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ guestPhone: asha.phone, idempotencySuffix: '919800000001' }),
    );
  });
});

describe('BillsService.receiptRecipient', () => {
  it('tells the payment screen which number the receipt will go to', async () => {
    const ctx = setup({ ...noContacts, qrGuests: [ravi] });
    await expect(ctx.service.receiptRecipient(actor, 'b1')).resolves.toEqual({
      phone: ravi.phone,
      guestName: 'Ravi',
      source: 'QR_GUEST',
      email: null,
      guestId: 'g-ravi',
      receiptsEnabled: true,
      sendingAvailable: true,
    });
  });

  it('has no number when none is known', async () => {
    const ctx = setup(noContacts);
    await expect(ctx.service.receiptRecipient(actor, 'b1')).resolves.toMatchObject({
      phone: null,
      source: null,
    });
  });
});
