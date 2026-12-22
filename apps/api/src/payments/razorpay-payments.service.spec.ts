import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@rms/db';

import type { BillsService } from '../bills/bills.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { QrGuestRepository } from '../qr-ordering/qr-guest.repository';
import { FakeRazorpayGateway } from './fake-razorpay.gateway';
import type { GatewayTransaction, PaymentGatewayRepository } from './payment-gateway.repository';
import type { RazorpayGateway } from './razorpay.gateway';
import { RazorpayHttpGateway } from './razorpay-http.gateway';
import {
  type GuestPaymentContext,
  RazorpayPaymentsService,
  toPaise,
} from './razorpay-payments.service';
import type { RazorpaySettingsService } from './razorpay-settings.service';
import { checkoutSignature, hmacSha256Hex } from './razorpay-signature';

const D = (value: string): Prisma.Decimal => new Prisma.Decimal(value);
const SHARE_ID = '11111111-1111-4111-8111-111111111111';
const WAITER_ID = '22222222-2222-4222-8222-222222222222';

const context: GuestPaymentContext = {
  restaurantId: 'r1',
  sessionId: 's1',
  guestId: 'g1',
  guestName: 'Priya',
  tableId: 't1',
  tableNumber: '7',
  captainUserId: WAITER_ID,
  restaurantName: 'The Spice Room',
  currency: 'INR',
  rates: { gstRate: D('0.00'), vatRate: D('0.00'), serviceChargeRate: D('0.00') },
};

function transaction(over: Partial<GatewayTransaction> = {}): GatewayTransaction {
  return {
    id: 'tx1',
    restaurantId: 'r1',
    billId: 'b1',
    qrSessionId: 's1',
    qrShareId: SHARE_ID,
    razorpayOrderId: 'order_1',
    razorpayPaymentLinkId: null,
    razorpayPaymentId: null,
    paymentLinkUrl: null,
    baseAmount: D('640.00'),
    tipAmount: D('50.00'),
    tipRecipientUserId: WAITER_ID,
    tipRecipientName: 'Ravi Kumar',
    totalAmount: D('690.00'),
    currency: 'INR',
    status: 'CREATED',
    source: 'QR_GUEST',
    provider: 'fake',
    razorpayCredentialId: null,
    routeAccountId: null,
    routeTransferAmount: null,
    platformFeeAmount: null,
    routeTransferId: null,
    routeTransferStatus: null,
    method: null,
    failureReason: null,
    expiresAt: null,
    createdAt: new Date(),
    capturedAt: null,
    ...over,
  };
}

/**
 * A QR visit whose bill is exactly ₹2,560 split four ways. QR bills settle to the paisa (no rupee
 * round-off), so the fixture uses 0% GST to keep the total a round number.
 */
function sessionView(shares: { status: string; paidAmount: Prisma.Decimal | null }[]) {
  return {
    id: 's1',
    tableId: 't1',
    status: 'OPEN',
    order: {
      id: 'o1',
      bills: [],
      items: [
        {
          id: 'i1',
          quantity: 1,
          unitPrice: D('2560.00'),
          taxClassSnapshot: 'GST',
          menuItem: { name: 'Thali', category: { taxClass: 'GST' } },
          qrRoundItems: [],
        },
      ],
    },
    shares,
  };
}

function setup(
  options: { stored?: GatewayTransaction; nodeEnv?: string; gateway?: RazorpayGateway } = {},
) {
  const nodeEnv = options.nodeEnv ?? 'test';
  let stored = options.stored ?? transaction();
  const gateway = options.gateway ?? new FakeRazorpayGateway();
  const repository = {
    findTipRecipients: jest.fn().mockResolvedValue([
      { id: WAITER_ID, name: 'Ravi Kumar' },
      { id: '33333333-3333-4333-8333-333333333333', name: 'Asha Rao' },
    ]),
    findActiveUser: jest.fn(async (_r: string, id: string) =>
      id === WAITER_ID ? { id, name: 'Ravi Kumar' } : null,
    ),
    findSettlementUserId: jest.fn().mockResolvedValue('u-captain'),
    findRestaurant: jest.fn().mockResolvedValue({
      defaultGstRate: D('0.00'),
      liquorVatRate: D('0.00'),
      serviceChargeEnabled: false,
      serviceChargePercent: D('0.00'),
    }),
    findGuestPhone: jest.fn().mockResolvedValue('9876543210'),
    findReusableGuestOrder: jest.fn().mockResolvedValue(null),
    findByOrderId: jest.fn(async (restaurantId: string, id: string) =>
      restaurantId === stored.restaurantId && id === stored.razorpayOrderId ? stored : null,
    ),
    findByLinkId: jest.fn().mockResolvedValue(null),
    findRouteByOrderId: jest.fn(async (id: string) =>
      stored.routeAccountId && id === stored.razorpayOrderId ? stored : null,
    ),
    findRouteByLinkId: jest.fn().mockResolvedValue(null),
    updateRouteTransfer: jest.fn().mockResolvedValue({ count: 1 }),
    findOpenShareLink: jest.fn().mockResolvedValue(null),
    findById: jest.fn(async () => stored),
    findBill: jest.fn().mockResolvedValue({
      id: 'b1',
      status: 'OPEN',
      order: {
        reservation: null,
        table: { id: 't1', tableNumber: '7', captainUserId: WAITER_ID },
      },
    }),
    findCompletedPaymentReference: jest.fn().mockResolvedValue(null),
    setFailureReason: jest.fn(),
    markCancelled: jest.fn(),
    create: jest.fn(async (data: Partial<GatewayTransaction>) => {
      stored = transaction({ ...data, id: 'tx-new' } as Partial<GatewayTransaction>);
      return stored;
    }),
    claimShare: jest.fn(),
    withLockedTransaction: jest.fn(async (_payment, run) => run({}, stored, true)),
    transaction: jest.fn(async (run: (tx: unknown) => unknown) => run({})),
    recordWebhookEvent: jest.fn().mockResolvedValue(true),
    markSharePaidOnline: jest.fn().mockResolvedValue(true),
    createPaidOnlineShare: jest.fn(),
    markCaptured: jest.fn(
      async (_tx, _id, data: { razorpayPaymentId: string; note?: string | null }) => {
        stored = {
          ...stored,
          status: 'CAPTURED',
          razorpayPaymentId: data.razorpayPaymentId,
          failureReason: data.note ?? null,
        };
      },
    ),
    markFailed: jest.fn(),
  };
  const shares = [
    { status: 'PAID', paidAmount: D('640.00') },
    { status: 'PAID', paidAmount: D('640.00') },
    { status: 'PAID', paidAmount: D('640.00') },
    { status: 'PAID', paidAmount: D('640.00') },
  ];
  const qrGuests = {
    withLockedSession: jest.fn(async (_r, _s, run) => run({}, { id: 's1', status: 'OPEN' })),
    findShareForGuest: jest.fn().mockResolvedValue({
      id: SHARE_ID,
      status: 'UNPAID',
      guestId: null,
      amount: D('640.00'),
    }),
    findSessionView: jest.fn().mockResolvedValue(sessionView(shares.slice(0, 3))),
  };
  const bills = {
    ensureOpenBill: jest.fn().mockResolvedValue({ id: 'b1', status: 'OPEN', billNumber: 'INV-1' }),
    settleQrSession: jest
      .fn()
      .mockResolvedValue({ billId: 'b1', tableId: 't1', closedSessions: ['s1'] }),
    announceClosedSessions: jest.fn(),
    sendQrSettlementReceipts: jest.fn(),
    recordPayment: jest.fn().mockResolvedValue({}),
  };
  const realtime = { publish: jest.fn() };
  const notifications = { deliver: jest.fn().mockResolvedValue(undefined) };
  const allowed = gateway.provider === 'razorpay' || nodeEnv !== 'production';
  const settings = {
    active: jest.fn().mockResolvedValue(
      allowed
        ? {
            gateway,
            credentialId: gateway.provider === 'razorpay' ? 'credential-1' : null,
            route: null,
          }
        : null,
    ),
    forTransaction: jest.fn(async (row: GatewayTransaction) =>
      allowed && gateway.provider === row.provider ? gateway : null,
    ),
    currentWebhookSecret: jest.fn().mockResolvedValue(allowed ? gateway.webhookSecret : null),
    routeWebhookSecret: jest.fn().mockReturnValue('route_webhook_secret'),
    applyRouteProductEvent: jest.fn().mockResolvedValue({ restaurantId: 'r1' }),
  };
  const service = new RazorpayPaymentsService(
    settings as unknown as RazorpaySettingsService,
    repository as unknown as PaymentGatewayRepository,
    qrGuests as unknown as QrGuestRepository,
    bills as unknown as BillsService,
    realtime as unknown as QrRealtimePublisher,
    notifications as unknown as NotificationsService,
  );
  function deliver(
    eventId: string | undefined,
    body: unknown,
    restaurantId = context.restaurantId,
  ) {
    const raw = Buffer.from(JSON.stringify(body));
    return service.handleWebhookEvent(
      restaurantId,
      raw,
      hmacSha256Hex(raw, gateway.webhookSecret),
      eventId,
    );
  }
  return {
    service,
    settings,
    deliver,
    gateway,
    repository,
    qrGuests,
    bills,
    realtime,
    notifications,
    shares,
    current: () => stored,
  };
}

describe('RazorpayPaymentsService', () => {
  it('converts rupees to integer paise without float drift', () => {
    expect(toPaise(D('2560.10'))).toBe(256010);
    expect(toPaise(D('0.29'))).toBe(29);
  });

  describe('guest options', () => {
    it('auto-selects the table captain and lists other waiters by first name', async () => {
      const { service } = setup();
      const options = await service.guestOptions(context);
      expect(options.defaultWaiterId).toBe(WAITER_ID);
      expect(options.waiters).toEqual([
        { id: WAITER_ID, name: 'Ravi', isTableCaptain: true },
        expect.objectContaining({ name: 'Asha', isTableCaptain: false }),
      ]);
      expect(options.provider).toBe('fake');
    });
  });

  it('keeps the fake gateway switched off in production', async () => {
    const { service, repository } = setup({ nodeEnv: 'production' });
    expect((await service.guestOptions(context)).enabled).toBe(false);
    await expect(service.createGuestOrder(context, { shareId: SHARE_ID })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(repository.create).not.toHaveBeenCalled();
  });

  describe('createGuestOrder', () => {
    it('charges the share plus the tip and claims an unassigned share', async () => {
      const { service, repository, qrGuests } = setup();
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      const order = await service.createGuestOrder(context, {
        shareId: SHARE_ID,
        tipAmount: '50.00',
        tipRecipientUserId: WAITER_ID,
      });
      expect(order.amountPaise).toBe(69000);
      expect(order).toMatchObject({
        baseAmount: '640.00',
        tipAmount: '50.00',
        totalAmount: '690.00',
      });
      expect(repository.claimShare).toHaveBeenCalledWith({}, SHARE_ID, 'g1', 'Priya');
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'QR_GUEST',
          qrShareId: SHARE_ID,
          tipRecipientUserId: WAITER_ID,
          tipRecipientName: 'Ravi Kumar',
        }),
      );
      // Fake mode hands back a signature the real verifier accepts.
      expect(order.fake?.razorpaySignature).toBe(
        checkoutSignature(order.razorpayOrderId, order.fake!.razorpayPaymentId, 'fake_key_secret'),
      );
    });

    it('uses the current merchant for guest checkout and pins the credential version', async () => {
      const { service, settings, repository, qrGuests } = setup();
      const gatewayA = new RazorpayHttpGateway('key-a', 'secret-a', 'webhook-a');
      const gatewayB = new RazorpayHttpGateway('key-b', 'secret-b', 'webhook-b');
      const orderA = jest.spyOn(gatewayA, 'createOrder').mockResolvedValue({ id: 'order_a' });
      const orderB = jest.spyOn(gatewayB, 'createOrder').mockResolvedValue({ id: 'order_b' });
      settings.active.mockImplementation(async (restaurantId: string) =>
        restaurantId === 'r1'
          ? { gateway: gatewayA, credentialId: 'a' }
          : { gateway: gatewayB, credentialId: 'b' },
      );
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      const first = await service.createGuestOrder(context, { shareId: SHARE_ID });
      expect(first.keyId).toBe('key-a');
      expect(repository.create).toHaveBeenLastCalledWith(
        expect.objectContaining({
          restaurantId: 'r1',
          razorpayCredentialId: 'a',
          razorpayOrderId: 'order_a',
        }),
      );
      const second = await service.createGuestOrder(
        { ...context, restaurantId: 'r2' },
        { shareId: SHARE_ID },
      );
      expect(second.keyId).toBe('key-b');
      expect(repository.create).toHaveBeenLastCalledWith(
        expect.objectContaining({
          restaurantId: 'r2',
          razorpayCredentialId: 'b',
          razorpayOrderId: 'order_b',
        }),
      );
      expect(orderA).toHaveBeenCalledTimes(1);
      expect(orderB).toHaveBeenCalledTimes(1);
    });

    it('rejects a tip for someone who is not active staff of this restaurant', async () => {
      const { service, repository } = setup();
      await expect(
        service.createGuestOrder(context, {
          shareId: SHARE_ID,
          tipAmount: '20.00',
          tipRecipientUserId: '44444444-4444-4444-8444-444444444444',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('drops the recipient when there is no tip', async () => {
      const { service, repository, qrGuests } = setup();
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      await service.createGuestOrder(context, { shareId: SHARE_ID, tipRecipientUserId: WAITER_ID });
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ tipRecipientUserId: null }),
      );
    });

    it('refuses an already-paid share and a share above the remaining balance', async () => {
      const { service, qrGuests } = setup();
      qrGuests.findShareForGuest.mockResolvedValueOnce({
        id: SHARE_ID,
        status: 'PAID',
        guestId: 'g1',
        amount: D('640.00'),
      });
      await expect(service.createGuestOrder(context, { shareId: SHARE_ID })).rejects.toBeInstanceOf(
        ConflictException,
      );
      // ₹2,000 already paid of ₹2,560: a ₹640 share no longer fits.
      qrGuests.findSessionView.mockResolvedValue(
        sessionView([{ status: 'PAID', paidAmount: D('2000.00') }]),
      );
      await expect(service.createGuestOrder(context, { shareId: SHARE_ID })).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('reuses an open checkout for a retried Pay with the same amounts', async () => {
      const { service, repository, qrGuests } = setup();
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      repository.findReusableGuestOrder.mockResolvedValue(transaction());
      const order = await service.createGuestOrder(context, {
        shareId: SHARE_ID,
        tipAmount: '50.00',
      });
      expect(order.razorpayOrderId).toBe('order_1');
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe('guest share QR (a tablemate scans to pay their share)', () => {
    const openLink = (over: Partial<GatewayTransaction> = {}) =>
      transaction({
        razorpayOrderId: null,
        razorpayPaymentLinkId: 'plink_open',
        paymentLinkUrl: 'https://rzp.io/fake/open',
        baseAmount: D('640.00'),
        tipAmount: D('0'),
        tipRecipientUserId: null,
        tipRecipientName: null,
        totalAmount: D('640.00'),
        expiresAt: new Date(Date.now() + 10 * 60_000),
        ...over,
      });

    it('makes a link for the unpaid share amount, with no tip', async () => {
      const { service, repository, qrGuests } = setup();
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      const link = await service.createGuestShareLink(context, SHARE_ID);
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'QR_GUEST',
          qrSessionId: 's1',
          qrShareId: SHARE_ID,
          razorpayPaymentLinkId: expect.stringMatching(/^plink_/),
          baseAmount: D('640.00'),
          tipAmount: D('0'),
          totalAmount: D('640.00'),
        }),
      );
      expect(link.paymentLinkUrl).toMatch(/^https:\/\/rzp\.io\//);
      expect(link.status).toBe('CREATED');
    });

    it('reuses the open QR while Razorpay says it is still unpaid', async () => {
      const { service, repository, qrGuests } = setup({ stored: openLink() });
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      repository.findOpenShareLink.mockResolvedValue(openLink());
      const link = await service.createGuestShareLink(context, SHARE_ID);
      expect(link.paymentLinkUrl).toBe('https://rzp.io/fake/open');
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('settles a QR that was already paid instead of making a new one', async () => {
      const { service, gateway, repository, qrGuests } = setup({ stored: openLink() });
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      repository.findOpenShareLink.mockResolvedValue(openLink());
      jest
        .spyOn(gateway, 'fetchPaymentLink')
        .mockResolvedValue({ status: 'paid', paymentId: 'pay_qr', method: 'upi' });
      const link = await service.createGuestShareLink(context, SHARE_ID);
      expect(link.status).toBe('CAPTURED');
      expect(repository.markSharePaidOnline).toHaveBeenCalledWith(
        {},
        SHARE_ID,
        expect.objectContaining({ razorpayPaymentId: 'pay_qr', tipAmount: D('0') }),
      );
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('refuses a share that is already paid', async () => {
      const { service, qrGuests } = setup();
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      qrGuests.findShareForGuest.mockResolvedValue({
        id: SHARE_ID,
        status: 'PAID',
        guestId: null,
        amount: D('640.00'),
      });
      await expect(service.createGuestShareLink(context, SHARE_ID)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('cancels an open QR for the share when someone starts paying it in the app', async () => {
      const { service, gateway, repository, qrGuests } = setup({ stored: openLink() });
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      repository.findOpenShareLink.mockResolvedValue(openLink());
      const cancel = jest.spyOn(gateway, 'cancelPaymentLink');
      await service.createGuestOrder(context, { shareId: SHARE_ID, tipAmount: '0.00' });
      expect(cancel).toHaveBeenCalledWith('plink_open');
      expect(repository.markCancelled).toHaveBeenCalledWith('tx1');
    });

    it('keeps the old link open and blocks Checkout when cancellation cannot be confirmed', async () => {
      const link = openLink();
      const { service, gateway, repository } = setup({ stored: link });
      repository.findOpenShareLink.mockResolvedValue(link);
      jest.spyOn(gateway, 'cancelPaymentLink').mockRejectedValue(new Error('Gateway timed out'));
      jest.spyOn(gateway, 'fetchPaymentLink').mockRejectedValue(new Error('Gateway timed out'));
      await expect(service.createGuestOrder(context, { shareId: SHARE_ID })).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(repository.markCancelled).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('is refused while online payment is off (production on the fake gateway)', async () => {
      const { service, repository } = setup({ nodeEnv: 'production' });
      await expect(service.createGuestShareLink(context, SHARE_ID)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe('verifyGuestPayment', () => {
    const signed = {
      razorpayOrderId: 'order_1',
      razorpayPaymentId: 'pay_1',
      razorpaySignature: checkoutSignature('order_1', 'pay_1', 'fake_key_secret'),
    };

    it('rejects a forged signature with 400 and changes nothing', async () => {
      const { service, repository } = setup();
      await expect(
        service.verifyGuestPayment(context, {
          ...signed,
          razorpaySignature: checkoutSignature('order_1', 'pay_1', 'guessed'),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.markCaptured).not.toHaveBeenCalled();
    });

    it('refuses fake-signed payments while online payment is off (production)', async () => {
      const { service, repository } = setup({ nodeEnv: 'production' });
      await expect(service.verifyGuestPayment(context, signed)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(repository.markCaptured).not.toHaveBeenCalled();
    });

    it("404s for another visit's order", async () => {
      const { service } = setup();
      await expect(
        service.verifyGuestPayment({ ...context, sessionId: 'other' }, signed),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('marks the share paid with its tip and waiter, then settles the covered bill', async () => {
      const { service, repository, bills, qrGuests, shares } = setup();
      qrGuests.findSessionView.mockResolvedValueOnce(sessionView(shares.slice(0, 3)));
      qrGuests.findSessionView.mockResolvedValue(sessionView(shares));
      await service.verifyGuestPayment(context, signed);
      expect(repository.markSharePaidOnline).toHaveBeenCalledWith({}, SHARE_ID, {
        amount: D('640.00'),
        tipAmount: D('50.00'),
        tipRecipientUserId: WAITER_ID,
        razorpayPaymentId: 'pay_1',
        paidAt: expect.any(Date),
      });
      expect(bills.ensureOpenBill).toHaveBeenCalledWith('r1', 'o1', 'u-captain');
      expect(bills.settleQrSession).toHaveBeenCalledWith(
        { restaurantId: 'r1', userId: null },
        {},
        'o1',
        's1',
      );
      expect(bills.announceClosedSessions).toHaveBeenCalledWith('r1', 't1', ['s1']);
      expect(bills.sendQrSettlementReceipts).toHaveBeenCalledWith({ restaurantId: 'r1' }, 'b1');
    });

    it('requires capture of the same payment on the real gateway', async () => {
      const gateway = new RazorpayHttpGateway('key', 'fake_key_secret', 'webhook');
      const fetchPayment = jest
        .spyOn(gateway, 'fetchOrderPayment')
        .mockResolvedValueOnce({ status: 'pending' })
        .mockResolvedValueOnce({ status: 'paid', paymentId: 'pay_other', method: 'upi' })
        .mockResolvedValueOnce({ status: 'paid', paymentId: 'pay_1', method: 'upi' });
      const { service, repository } = setup({
        stored: transaction({ provider: 'razorpay' }),
        gateway,
      });
      await expect(service.verifyGuestPayment(context, signed)).rejects.toBeInstanceOf(
        ConflictException,
      );
      await expect(service.verifyGuestPayment(context, signed)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(repository.markCaptured).not.toHaveBeenCalled();
      await service.verifyGuestPayment(context, signed);
      expect(fetchPayment).toHaveBeenCalledWith('order_1');
      expect(repository.markCaptured).toHaveBeenCalledWith(
        {},
        'tx1',
        expect.objectContaining({ razorpayPaymentId: 'pay_1', method: 'upi' }),
      );
    });

    it('records a full refund note when a discount makes the existing share too large', async () => {
      const { service, repository, qrGuests, bills } = setup();
      const view = sessionView([]);
      qrGuests.findSessionView.mockResolvedValue({
        ...view,
        order: {
          ...view.order,
          bills: [
            {
              status: 'OPEN',
              discountAmount: D('2000.00'),
              gstRate: D('0.00'),
              vatRate: D('0.00'),
              serviceChargeRate: D('0.00'),
              serviceChargeRemoved: false,
            },
          ],
        },
      });
      await service.verifyGuestPayment(context, signed);
      expect(repository.markSharePaidOnline).not.toHaveBeenCalled();
      expect(repository.createPaidOnlineShare).not.toHaveBeenCalled();
      expect(bills.settleQrSession).not.toHaveBeenCalled();
      expect(repository.markCaptured).toHaveBeenCalledWith(
        {},
        'tx1',
        expect.objectContaining({ note: expect.stringMatching(/Refund the full payment/) }),
      );
    });

    it('does not settle while tablemates still owe', async () => {
      const { service, qrGuests, bills, realtime } = setup();
      qrGuests.findSessionView.mockResolvedValue(
        sessionView([
          { status: 'PAID', paidAmount: D('640.00') },
          { status: 'UNPAID', paidAmount: null },
        ]),
      );
      await service.verifyGuestPayment(context, signed);
      expect(bills.settleQrSession).not.toHaveBeenCalled();
      expect(realtime.publish).toHaveBeenCalledWith('r1', ['s1'], {
        kind: 'bill.changed',
        tableId: 't1',
      });
    });
  });

  describe('capture idempotency (verify + webhook, duplicate deliveries)', () => {
    it('applies the payment once however often it is reported', async () => {
      const { service, deliver, repository, bills, qrGuests, shares, current, notifications } =
        setup();
      qrGuests.findSessionView.mockResolvedValueOnce(sessionView(shares.slice(0, 3)));
      qrGuests.findSessionView.mockResolvedValue(sessionView(shares));
      const body = {
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', method: 'upi' } } },
      };
      await deliver('evt_1', body);
      await deliver('evt_1', body); // Razorpay retry
      await service.verifyGuestPayment(context, {
        razorpayOrderId: 'order_1',
        razorpayPaymentId: 'pay_1',
        razorpaySignature: checkoutSignature('order_1', 'pay_1', 'fake_key_secret'),
      });
      expect(current().status).toBe('CAPTURED');
      expect(repository.markCaptured).toHaveBeenCalledTimes(1);
      expect(repository.markSharePaidOnline).toHaveBeenCalledTimes(1);
      expect(repository.recordWebhookEvent).toHaveBeenCalledWith({}, 'evt_1', 'tx1');
      // Settlement is retried each time (self-healing) but is itself idempotent in BillsService.
      expect(bills.settleQrSession).toHaveBeenCalled();
      expect(notifications.deliver).toHaveBeenCalledTimes(1);
    });

    it('never applies a second, different payment for the same order', async () => {
      const { deliver, repository, notifications } = setup({
        stored: transaction({ status: 'CAPTURED', razorpayPaymentId: 'pay_1' }),
      });
      await deliver('evt_2', {
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_2', order_id: 'order_1' } } },
      });
      expect(repository.markCaptured).not.toHaveBeenCalled();
      expect(repository.markSharePaidOnline).not.toHaveBeenCalled();
      expect(notifications.deliver).not.toHaveBeenCalled();
    });

    it('records a refund note instead of a share when the visit already closed', async () => {
      const { deliver, repository } = setup();
      repository.withLockedTransaction.mockImplementation(async (_payment, run) =>
        run({}, transaction(), false),
      );
      await deliver(undefined, {
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } },
      });
      expect(repository.markSharePaidOnline).not.toHaveBeenCalled();
      expect(repository.markCaptured).toHaveBeenCalledWith(
        {},
        'tx1',
        expect.objectContaining({ note: expect.stringMatching(/Refund/) }),
      );
    });

    it('marks a failed attempt but lets a later capture win', async () => {
      const { deliver, repository } = setup();
      await deliver('evt_f', {
        event: 'payment.failed',
        payload: {
          payment: { entity: { id: 'pay_x', order_id: 'order_1', error_description: 'Declined' } },
        },
      });
      expect(repository.markFailed).toHaveBeenCalledWith('tx1', 'Declined');
    });

    it('cannot settle another restaurant’s order via a tenant webhook', async () => {
      const { deliver, repository } = setup();
      await deliver(
        'evt_tenant',
        {
          event: 'payment.captured',
          payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } },
        },
        'r2',
      );
      expect(repository.findByOrderId).toHaveBeenCalledWith('r2', 'order_1');
      expect(repository.withLockedTransaction).not.toHaveBeenCalled();
    });

    it('uses the original credential version to verify an in-flight payment', async () => {
      const row = transaction({ provider: 'razorpay', razorpayCredentialId: 'credential-1' });
      const original = new RazorpayHttpGateway('old-key', 'old-secret', 'old-webhook');
      const { service, settings, repository } = setup({ stored: row, gateway: original });
      settings.currentWebhookSecret.mockResolvedValue('new-webhook');
      const raw = Buffer.from(
        JSON.stringify({
          event: 'payment.captured',
          payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } },
        }),
      );
      await expect(
        service.handleWebhookEvent('r1', raw, hmacSha256Hex(raw, 'new-webhook')),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.withLockedTransaction).not.toHaveBeenCalled();
      await service.handleWebhookEvent('r1', raw, hmacSha256Hex(raw, 'old-webhook'));
      expect(settings.forTransaction).toHaveBeenCalledWith(row);
      expect(repository.markCaptured).toHaveBeenCalledTimes(1);
    });

    it('ignores events for orders it does not know', async () => {
      const { deliver, repository } = setup();
      await deliver('evt', {
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_1', order_id: 'order_unknown' } } },
      });
      expect(repository.withLockedTransaction).not.toHaveBeenCalled();
    });

    it.each([
      null,
      {
        event: 'payment.captured',
        payload: { payment: { entity: { id: 42, order_id: 'order_1' } } },
      },
      { event: 'payment_link.paid', payload: { payment: { entity: { id: 'pay_1' } } } },
    ])('rejects a malformed webhook before looking up any payment (%j)', async (body) => {
      const { deliver, repository } = setup();
      await expect(deliver('evt', body)).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.findByOrderId).not.toHaveBeenCalled();
      expect(repository.findByLinkId).not.toHaveBeenCalled();
    });
  });

  describe('payment received notification', () => {
    const captured = { razorpayPaymentId: 'pay_1', method: 'upi' };

    it('tells the captain a share was paid, with the amount and tip', async () => {
      const { service, notifications } = setup();
      await service.capture(transaction(), captured);
      expect(notifications.deliver).toHaveBeenCalledTimes(1);
      expect(notifications.deliver).toHaveBeenCalledWith(
        'r1',
        [WAITER_ID],
        {
          type: 'PAYMENT_RECEIVED',
          title: 'Payment received · Table 7',
          body: '₹690 received online, including a ₹50 tip.',
          entity: 'BILL',
          entityId: 'b1',
          tableId: 't1',
        },
        { url: '/billing/b1', tag: 'payment-tx1' },
      );
    });

    it('says the table has paid in full once the bill is paid', async () => {
      const untipped = transaction({ tipAmount: D('0.00'), totalAmount: D('640.00') });
      const { service, repository, notifications } = setup({ stored: untipped });
      repository.findBill.mockResolvedValue({
        id: 'b1',
        status: 'PAID',
        order: {
          reservation: null,
          table: { id: 't1', tableNumber: '7', captainUserId: WAITER_ID },
        },
      });
      await service.capture(untipped, captured);
      expect(notifications.deliver).toHaveBeenCalledWith(
        'r1',
        [WAITER_ID],
        expect.objectContaining({
          title: 'Table 7 has paid in full',
          body: '₹640 received online.',
        }),
        expect.anything(),
      );
    });

    it('flags a payment that could not be applied as needing attention', async () => {
      const { service, repository, notifications } = setup();
      repository.withLockedTransaction.mockImplementation(async (_payment, run) =>
        run({}, transaction(), false),
      );
      await service.capture(transaction(), captured);
      expect(notifications.deliver).toHaveBeenCalledWith(
        'r1',
        [WAITER_ID],
        expect.objectContaining({
          title: 'Payment needs attention · Table 7',
          body: '₹690 received online, including a ₹50 tip. Open the bill for details.',
        }),
        expect.anything(),
      );
    });

    it('notifies for a staff payment link', async () => {
      const link = transaction({ source: 'STAFF_POS', qrSessionId: null, qrShareId: null });
      const { service, notifications } = setup({ stored: link });
      await service.capture(link, captured);
      expect(notifications.deliver).toHaveBeenCalledWith(
        'r1',
        [WAITER_ID],
        expect.objectContaining({ type: 'PAYMENT_RECEIVED', entityId: 'b1' }),
        { url: '/billing/b1', tag: 'payment-tx1' },
      );
    });

    it("falls back to the reservation's captain, and otherwise tells nobody", async () => {
      const RESERVATION_CAPTAIN = '44444444-4444-4444-8444-444444444444';
      const { service, repository, notifications } = setup();
      repository.findBill.mockResolvedValue({
        id: 'b1',
        status: 'OPEN',
        order: {
          reservation: { captainUserId: RESERVATION_CAPTAIN },
          table: { id: 't1', tableNumber: '7', captainUserId: null },
        },
      });
      await service.capture(transaction(), captured);
      expect(notifications.deliver).toHaveBeenCalledWith(
        'r1',
        [RESERVATION_CAPTAIN],
        expect.anything(),
        expect.anything(),
      );

      const nobody = setup();
      nobody.repository.findBill.mockResolvedValue({
        id: 'b1',
        status: 'OPEN',
        order: { reservation: null, table: { id: 't1', tableNumber: '7', captainUserId: null } },
      });
      await nobody.service.capture(transaction(), captured);
      expect(nobody.repository.markCaptured).toHaveBeenCalledTimes(1);
      expect(nobody.notifications.deliver).not.toHaveBeenCalled();
    });

    it('never fails the payment when the notification fails', async () => {
      const { service, repository, notifications, current } = setup();
      notifications.deliver.mockRejectedValue(new Error('push down'));
      await expect(service.capture(transaction(), captured)).resolves.toBeUndefined();
      expect(repository.markCaptured).toHaveBeenCalledTimes(1);
      expect(current().status).toBe('CAPTURED');
    });
  });

  describe('staff payment link', () => {
    it('keeps the receipt when another delivery recorded the same staff payment first', async () => {
      const link = transaction({ source: 'STAFF_POS', qrSessionId: null });
      const { service, repository, bills } = setup({ stored: link });
      Object.assign(repository, {
        findBill: jest
          .fn()
          .mockResolvedValue({ id: 'b1', status: 'OPEN', order: { table: { id: 't1' } } }),
      });
      bills.recordPayment.mockRejectedValue(new ConflictException('Bill is already paid'));
      repository.findCompletedPaymentReference.mockResolvedValue('pay_9');
      await service.capture(link, { razorpayPaymentId: 'pay_9', method: 'upi' });
      expect(repository.setFailureReason).toHaveBeenCalledTimes(1);
      expect(repository.setFailureReason).toHaveBeenCalledWith('tx1', null);
    });

    it('settles the bill with the link total, tip and waiter, recorded by no staff user', async () => {
      const link = transaction({
        source: 'STAFF_POS',
        qrSessionId: null,
        qrShareId: null,
        razorpayOrderId: null,
        razorpayPaymentLinkId: 'plink_1',
        baseAmount: D('2559.90'),
        tipAmount: D('100.00'),
        totalAmount: D('2659.90'),
      });
      const { deliver, repository, bills } = setup({ stored: link });
      repository.findByLinkId.mockResolvedValue(link);
      Object.assign(repository, {
        findBill: jest.fn().mockResolvedValue({
          id: 'b1',
          status: 'OPEN',
          order: { table: { id: 't1' } },
        }),
      });
      await deliver('evt_l', {
        event: 'payment_link.paid',
        payload: {
          payment_link: { entity: { id: 'plink_1' } },
          payment: { entity: { id: 'pay_9', method: 'upi' } },
        },
      });
      expect(bills.recordPayment).toHaveBeenCalledWith({ restaurantId: 'r1', userId: null }, 'b1', {
        paymentMethod: 'RAZORPAY',
        amount: '2659.90',
        tipAmount: '100.00',
        referenceNumber: 'pay_9',
        tipBreakdown: [
          { userId: WAITER_ID, name: 'Ravi Kumar', amount: '100.00', razorpayPaymentId: 'pay_9' },
        ],
      });
      expect(repository.markSharePaidOnline).not.toHaveBeenCalled();
    });
  });

  describe('closing open links when staff take the money another way', () => {
    const staffLink = (over: Partial<GatewayTransaction> = {}) =>
      transaction({
        source: 'STAFF_POS',
        qrSessionId: null,
        qrShareId: null,
        razorpayOrderId: null,
        razorpayPaymentLinkId: 'plink_1',
        expiresAt: new Date(Date.now() + 10 * 60_000),
        ...over,
      });

    function withOpenLinks(links: GatewayTransaction[], gateway?: RazorpayGateway) {
      const env = setup({ stored: links[0], ...(gateway && { gateway }) });
      Object.assign(env.repository, { findOpenLinks: jest.fn().mockResolvedValue(links) });
      return env;
    }

    it('registers itself so bills close open links before cash, cancellation or a discount', () => {
      const { service, bills } = setup();
      Object.assign(bills, { useOpenPaymentLinkCloser: jest.fn() });
      service.onModuleInit();
      expect(
        (bills as unknown as { useOpenPaymentLinkCloser: jest.Mock }).useOpenPaymentLinkCloser,
      ).toHaveBeenCalledWith(expect.any(Function));
    });

    it('cancels the staff link with Razorpay before cash is recorded', async () => {
      const gateway = new FakeRazorpayGateway();
      const cancel = jest.spyOn(gateway, 'cancelPaymentLink');
      const link = staffLink();
      const { service, repository } = withOpenLinks([link], gateway);
      await service.closeOpenLinks('r1', { billId: 'b1' });
      expect(
        (repository as unknown as { findOpenLinks: jest.Mock }).findOpenLinks,
      ).toHaveBeenCalledWith('r1', { billId: 'b1' });
      expect(cancel).toHaveBeenCalledWith('plink_1');
      expect(repository.markCancelled).toHaveBeenCalledWith('tx1');
    });

    it('refuses the cash payment when the guest paid the link first, and settles the bill online', async () => {
      const gateway = new FakeRazorpayGateway();
      jest.spyOn(gateway, 'cancelPaymentLink').mockRejectedValue(new Error('already paid'));
      jest
        .spyOn(gateway, 'fetchPaymentLink')
        .mockResolvedValue({ status: 'paid', paymentId: 'pay_9', method: 'upi' });
      const { service, repository, bills } = withOpenLinks([staffLink()], gateway);
      Object.assign(repository, {
        findBill: jest
          .fn()
          .mockResolvedValue({ id: 'b1', status: 'OPEN', order: { table: { id: 't1' } } }),
      });
      await expect(service.closeOpenLinks('r1', { billId: 'b1' })).rejects.toThrow(
        'This bill was just paid online',
      );
      expect(bills.recordPayment).toHaveBeenCalledWith(
        { restaurantId: 'r1', userId: null },
        'b1',
        expect.objectContaining({ paymentMethod: 'RAZORPAY', referenceNumber: 'pay_9' }),
      );
    });

    it('blocks the payment while Razorpay has not confirmed the link is closed', async () => {
      const gateway = new FakeRazorpayGateway();
      jest.spyOn(gateway, 'cancelPaymentLink').mockRejectedValue(new Error('timeout'));
      jest.spyOn(gateway, 'fetchPaymentLink').mockRejectedValue(new Error('timeout'));
      const { service, repository } = withOpenLinks([staffLink()], gateway);
      await expect(service.closeOpenLinks('r1', { billId: 'b1' })).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(repository.markCancelled).not.toHaveBeenCalled();
    });

    it('retires an expired link without cancelling it, even when its credentials are gone', async () => {
      const gateway = new FakeRazorpayGateway();
      const cancel = jest.spyOn(gateway, 'cancelPaymentLink');
      const expired = staffLink({ expiresAt: new Date(Date.now() - 60_000) });
      const { service, repository, settings } = withOpenLinks([expired], gateway);
      settings.forTransaction.mockResolvedValue(null);
      await service.closeOpenLinks('r1', { billId: 'b1' });
      expect(cancel).not.toHaveBeenCalled();
      expect(repository.markCancelled).toHaveBeenCalledWith('tx1');
    });

    it('closes a guest share QR before staff mark that share paid', async () => {
      const gateway = new FakeRazorpayGateway();
      const cancel = jest.spyOn(gateway, 'cancelPaymentLink');
      const shareLink = transaction({
        razorpayOrderId: null,
        razorpayPaymentLinkId: 'plink_share',
        expiresAt: new Date(Date.now() + 10 * 60_000),
      });
      const { service, repository } = withOpenLinks([shareLink], gateway);
      await service.closeOpenLinks('r1', { qrShareId: SHARE_ID });
      expect(
        (repository as unknown as { findOpenLinks: jest.Mock }).findOpenLinks,
      ).toHaveBeenCalledWith('r1', { qrShareId: SHARE_ID });
      expect(cancel).toHaveBeenCalledWith('plink_share');
    });
  });

  describe('Route (paid through Restro)', () => {
    const route = { accountId: 'acc_restaurant1', feePercent: D('2') };

    function routeSetup() {
      const ctx = setup();
      ctx.settings.active.mockResolvedValue({ gateway: ctx.gateway, credentialId: null, route });
      return ctx;
    }

    function deliverRoute(service: RazorpayPaymentsService, body: unknown, secret?: string) {
      const raw = Buffer.from(JSON.stringify(body));
      return service.handleRouteWebhookEvent(
        raw,
        hmacSha256Hex(raw, secret ?? 'route_webhook_secret'),
        'evt_route',
      );
    }

    it('creates the guest order with a transfer of the bill less the fee, plus the whole tip', async () => {
      const { service, gateway, repository, qrGuests } = routeSetup();
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      const createOrder = jest.spyOn(gateway, 'createOrder');
      await service.createGuestOrder(context, {
        shareId: SHARE_ID,
        tipAmount: '50.00',
        tipRecipientUserId: WAITER_ID,
      });
      const created = repository.create.mock.calls[0]![0] as Partial<GatewayTransaction> & {
        id: string;
      };
      // 2% of 640.00 = 12.80 kept; 627.20 + 50.00 tip transferred.
      expect(createOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          amountPaise: 69000,
          transfers: [
            {
              account: 'acc_restaurant1',
              amountPaise: 67720,
              notes: { transaction_id: created.id, restaurant_id: 'r1', bill_id: 'b1' },
            },
          ],
        }),
      );
      expect(created).toMatchObject({
        routeAccountId: 'acc_restaurant1',
        razorpayCredentialId: null,
      });
      expect(created.routeTransferAmount?.toFixed(2)).toBe('677.20');
      expect(created.platformFeeAmount?.toFixed(2)).toBe('12.80');
      expect(repository.findReusableGuestOrder).toHaveBeenCalledWith(
        expect.objectContaining({ routeAccountId: 'acc_restaurant1' }),
      );
    });

    it('sends no transfers for the restaurant’s own keys', async () => {
      const { service, gateway, repository, qrGuests } = setup();
      qrGuests.findSessionView.mockResolvedValue(sessionView([]));
      const createOrder = jest.spyOn(gateway, 'createOrder');
      await service.createGuestOrder(context, { shareId: SHARE_ID });
      expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ transfers: undefined }));
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ routeAccountId: null, routeTransferAmount: null }),
      );
    });

    it('rejects a platform webhook not signed with Restro’s secret', async () => {
      const { service, repository } = routeSetup();
      await expect(
        deliverRoute(
          service,
          {
            event: 'payment.captured',
            payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } },
          },
          'someone-else',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.findRouteByOrderId).not.toHaveBeenCalled();
    });

    it('captures a Route payment reported on the platform webhook', async () => {
      const stored = transaction({ routeAccountId: 'acc_restaurant1' });
      const { service, repository } = setup({ stored });
      await deliverRoute(service, {
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', method: 'upi' } } },
      });
      expect(repository.findRouteByOrderId).toHaveBeenCalledWith('order_1');
      expect(repository.markCaptured).toHaveBeenCalledWith(
        {},
        'tx1',
        expect.objectContaining({ razorpayPaymentId: 'pay_1' }),
      );
    });

    it('records the transfer to the restaurant against the transaction in its notes', async () => {
      const { service, repository } = routeSetup();
      await deliverRoute(service, {
        event: 'transfer.processed',
        payload: {
          transfer: {
            entity: {
              id: 'trf_1',
              status: 'processed',
              recipient: 'acc_restaurant1',
              notes: { transaction_id: '44444444-4444-4444-8444-444444444444' },
            },
          },
        },
      });
      expect(repository.updateRouteTransfer).toHaveBeenCalledWith(
        '44444444-4444-4444-8444-444444444444',
        'acc_restaurant1',
        { id: 'trf_1', status: 'processed' },
      );
    });

    it('keeps the linked account activation current from product webhooks', async () => {
      const { service, settings } = routeSetup();
      await deliverRoute(service, {
        event: 'product.route.needs_clarification',
        payload: {
          merchant_product: {
            entity: {
              id: 'acc_prd_1',
              activation_status: 'needs_clarification',
              merchant_id: 'acc_restaurant1',
            },
            data: {
              requirements: [
                { field_reference: 'settlements.ifsc_code', reason_code: 'field_missing' },
              ],
            },
          },
        },
      });
      expect(settings.applyRouteProductEvent).toHaveBeenCalledWith('acc_restaurant1', {
        id: 'acc_prd_1',
        activationStatus: 'needs_clarification',
        requirements: [
          {
            field: 'settlements.ifsc_code',
            reason: 'field_missing',
            description: null,
            resolutionUrl: null,
          },
        ],
      });
    });
  });
});
