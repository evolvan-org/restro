import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { BillInvoice, RecordPaymentResponse } from '@rms/api-contract';

import type { Actor } from '../common/auth/authenticated-request';
import type { RateLimitService } from '../common/rate-limit/rate-limit.service';
import type { EmailService } from '../email/email.service';
import { EmailDeliveryError } from '../email/email.types';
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

function setup(
  contacts: ReceiptContacts,
  receiptsEnabled = true,
  bill: { status: string; paidPrintCount: number } = { status: 'PAID', paidPrintCount: 0 },
) {
  const repository = {
    receiptContacts: jest.fn().mockResolvedValue(contacts),
    find: jest.fn().mockResolvedValue({ id: 'b1', ...bill }),
    recordEvent: jest.fn().mockResolvedValue(undefined),
    saveGuestEmail: jest.fn().mockResolvedValue(undefined),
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
  const limits = { consume: jest.fn().mockResolvedValue(undefined) };
  const email = { send: jest.fn().mockResolvedValue(undefined) };
  const service = new BillsService(
    repository,
    { publish: jest.fn() } as unknown as QrRealtimePublisher,
    {} as LossFlagService,
    whatsApp as unknown as WhatsAppService,
    waRepo as unknown as WhatsAppSettingsRepository,
    {} as BillApprovalService,
    limits as unknown as RateLimitService,
    email as unknown as EmailService,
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
  return { service, whatsApp, waRepo, repository, limits, email };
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

describe('BillsService.sendReceipt (REST-134)', () => {
  const byEmail = { channel: 'EMAIL' as const, email: 'asha@example.com', saveToGuest: false };

  it('emails the Bill receipt template with the PDF attached', async () => {
    const ctx = setup({ ...noContacts, reservationGuest: asha });
    await expect(ctx.service.sendReceipt(actor, 'b1', byEmail)).resolves.toEqual({
      channel: 'EMAIL',
      status: 'SENT',
    });
    expect(ctx.limits.consume).toHaveBeenCalledWith('BILL_RECEIPT_SEND', 'b1', 10, 10 * 60_000);
    expect(ctx.email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: { email: 'asha@example.com', name: 'Asha' },
        template: 'BILL_RECEIPT',
        variables: expect.objectContaining({ guestName: 'Asha', amount: 'INR 500.00' }),
        attachments: [{ name: 'Receipt-INV-0000-000000.pdf', content: expect.any(Buffer) }],
      }),
    );
  });

  it('saves the email to the guest only when asked and the guest is known', async () => {
    const known = setup({ ...noContacts, reservationGuest: asha });
    await known.service.sendReceipt(actor, 'b1', { ...byEmail, saveToGuest: true });
    expect(known.repository.saveGuestEmail).toHaveBeenCalledWith('r1', 'g-asha', byEmail.email);

    const unknown = setup(noContacts);
    await unknown.service.sendReceipt(actor, 'b1', { ...byEmail, saveToGuest: true });
    expect(unknown.repository.saveGuestEmail).not.toHaveBeenCalled();

    const unchecked = setup({ ...noContacts, reservationGuest: asha });
    await unchecked.service.sendReceipt(actor, 'b1', byEmail);
    expect(unchecked.repository.saveGuestEmail).not.toHaveBeenCalled();
  });

  it('turns an email delivery failure into a 503', async () => {
    const ctx = setup({ ...noContacts, reservationGuest: asha });
    ctx.email.send.mockRejectedValueOnce(new EmailDeliveryError(500));
    await expect(ctx.service.sendReceipt(actor, 'b1', byEmail)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(ctx.repository.recordEvent).not.toHaveBeenCalled();
  });

  it('resends over WhatsApp without deduplicating against the automatic send', async () => {
    const ctx = setup({ ...noContacts, reservationGuest: asha });
    await expect(
      ctx.service.sendReceipt(actor, 'b1', { channel: 'WHATSAPP', phone: asha.phone }),
    ).resolves.toEqual({ channel: 'WHATSAPP', status: 'SENT' });
    expect(ctx.whatsApp.sendBillPaidReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        guestPhone: asha.phone,
        guestName: 'Asha',
        idempotencySuffix: expect.stringMatching(/^resend\d+$/),
      }),
    );
    expect(ctx.waRepo.createMessage).toHaveBeenCalledWith(
      expect.objectContaining({ toPhone: asha.phone, status: 'QUEUED' }),
    );
  });

  it('refuses a WhatsApp resend when receipts are switched off', async () => {
    const ctx = setup({ ...noContacts, reservationGuest: asha }, false);
    await expect(
      ctx.service.sendReceipt(actor, 'b1', { channel: 'WHATSAPP', phone: asha.phone }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses an OPEN bill with 409', async () => {
    const ctx = setup(noContacts, true, { status: 'OPEN', paidPrintCount: 0 });
    await expect(ctx.service.sendReceipt(actor, 'b1', byEmail)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(ctx.limits.consume).not.toHaveBeenCalled();
  });

  it('records RECEIPT_SENT with a masked recipient and the duplicate flag', async () => {
    const ctx = setup({ ...noContacts, reservationGuest: asha }, true, {
      status: 'PAID',
      paidPrintCount: 1,
    });
    await ctx.service.sendReceipt(actor, 'b1', byEmail);
    expect(ctx.repository.recordEvent).toHaveBeenCalledWith('r1', 'b1', {
      kind: 'RECEIPT_SENT',
      actorId: 'u1',
      data: { channel: 'EMAIL', to: 'a***@example.com', duplicate: 'true', status: 'SENT' },
    });
  });
});
