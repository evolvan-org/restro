import {
  ConflictException,
  ForbiddenException,
  GoneException,
  UnauthorizedException,
} from '@nestjs/common';
import type { QrSplitRequest } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import type { RateLimitService } from '../common/rate-limit/rate-limit.service';
import type { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import type { RazorpayPaymentsService } from '../payments/razorpay-payments.service';
import type { PhoneVerificationService } from '../phone-verification/phone-verification.service';
import type { QrEscalationService } from './qr-escalation.service';
import type { QrGuestRepository, QrTableContext } from './qr-guest.repository';
import { hashGuestSecret, QrGuestService } from './qr-guest.service';
import type { QrNotifier } from './qr-notifier.service';

/** A dish that can be ordered (REST-102): reviewed recipe whose ingredients have opening stock. */
const SET_UP = {
  recipeRequired: true,
  recipeSource: 'MANUAL' as const,
  recipeReviewedAt: null,
  customizations: null,
  recipeItems: [{ variantId: null, stockItem: { openedAt: new Date('2026-11-01T00:00:00Z') } }],
  modifierRecipeItems: [],
  variants: [],
};

const TOKEN = 'a'.repeat(64);
const SECRET = 's'.repeat(43);

function table(overrides: Partial<QrTableContext> = {}): QrTableContext {
  return {
    id: 't7',
    restaurantId: 'r1',
    tableNumber: '7',
    isActive: true,
    captainUserId: 'arjun',
    currentStatus: { code: 'AVAILABLE' },
    onHold: false,
    captain: { id: 'arjun', name: 'Arjun Mehta', status: 'ACTIVE', lastSeenAt: new Date() },
    restaurant: {
      id: 'r1',
      name: 'The Spice Room',
      status: 'ACTIVE',
      currency: 'INR',
      defaultGstRate: new Prisma.Decimal(5),
      qrOrderingEnabled: true,
      qrSplitBillsEnabled: false,
      qrEscalationMinutes: 3,
      guestPhone: '+91 80 4123 4567',
      brandColor: null,
    },
    ...overrides,
  } as QrTableContext;
}

function setup(context: QrTableContext = table()) {
  const tx = {};
  const repository = {
    findTableByToken: jest.fn().mockResolvedValue(context),
    openNoCaptainAlert: jest.fn().mockResolvedValue(true),
    findGuestBySecret: jest.fn().mockResolvedValue({
      guestId: 'g1',
      sessionId: 's1',
      restaurantId: 'r1',
      tableId: 't7',
      displayName: 'Riya',
      sessionStatus: 'OPEN',
      closedAt: null,
    }),
    withLockedSession: jest.fn(
      (_r: string, _s: string, run: (tx: unknown, s: unknown) => unknown) =>
        run(tx, { id: 's1', status: 'OPEN', tableId: context.id }),
    ),
    findRoundByIdempotencyKey: jest.fn().mockResolvedValue(null),
    findCartForSubmit: jest.fn().mockResolvedValue([
      {
        id: 'c1',
        menuItemId: 'm1',
        quantity: 2,
        specialInstructions: null,
        addedByGuestId: 'g1',
        menuItem: {
          price: new Prisma.Decimal('320.00'),
          isAvailable: true,
          isActive: true,
          name: 'Paneer Tikka',
          restaurantId: 'r1',
          ...SET_UP,
        },
      },
    ]),
    createRound: jest.fn().mockResolvedValue({ id: 'round-1', roundNumber: 1 }),
    findShareForGuest: jest.fn(),
    requestSharePayment: jest.fn(),
    findSessionView: jest.fn().mockResolvedValue(null),
    findUserNames: jest.fn().mockResolvedValue(new Map()),
    join: jest.fn(async (input: { verifyPhone: (tx: unknown) => Promise<Date> }) => {
      await input.verifyPhone(tx);
      return { guestId: 'g9', sessionId: 's1' };
    }),
  };
  const notifier = {
    noCaptainScan: jest.fn(),
    live: jest.fn(),
    roundSubmitted: jest.fn(),
    toCaptain: jest.fn(),
  };
  const realtime = {
    publicConfig: () => ({ key: 'k', cluster: 'ap2' }),
    sessionChannel: (id: string) => `c-${id}`,
  };
  const rateLimit = { consume: jest.fn().mockResolvedValue(undefined) };
  const escalation = { sweep: jest.fn().mockResolvedValue(1) };
  const phoneVerification = {
    send: jest.fn().mockResolvedValue({ challengeId: 'c' }),
    verify: jest.fn(),
    consumeIn: jest.fn().mockResolvedValue(new Date('2026-12-08T10:00:00Z')),
  };
  const service = new QrGuestService(
    repository as unknown as QrGuestRepository,
    notifier as unknown as QrNotifier,
    realtime as unknown as QrRealtimePublisher,
    rateLimit as unknown as RateLimitService,
    escalation as unknown as QrEscalationService,
    {} as unknown as RazorpayPaymentsService,
    phoneVerification as unknown as PhoneVerificationService,
  );
  return { service, repository, notifier, escalation, rateLimit, phoneVerification };
}

describe('QrGuestService.state', () => {
  it('maps restaurant, table and captain to the ordering state', () => {
    expect(QrGuestService.state(table())).toBe('OPEN');
    expect(QrGuestService.state(table({ captain: null, captainUserId: null }))).toBe('NO_CAPTAIN');
    expect(
      QrGuestService.state(
        table({ captain: { id: 'x', name: 'X', status: 'INACTIVE', lastSeenAt: null } }),
      ),
    ).toBe('NO_CAPTAIN');
    expect(QrGuestService.state(table({ isActive: false }))).toBe('TABLE_INACTIVE');
    const closed = table();
    closed.restaurant.qrOrderingEnabled = false;
    expect(QrGuestService.state(closed)).toBe('CLOSED');
  });
});

describe('QrGuestService reserved and cleaning tables (option B)', () => {
  it('blocks new guests at a table held for a booking or waiting to be cleaned', () => {
    expect(QrGuestService.state(table({ onHold: true }))).toBe('TABLE_RESERVED');
    expect(QrGuestService.state(table({ currentStatus: { code: 'NEEDS_CLEANING' } }))).toBe(
      'TABLE_CLEANING',
    );
  });

  it('decides the hold live, not from the stored status the minute sweep updates', () => {
    // Stored status still says Reserved but the booking moved: the guest can order.
    expect(
      QrGuestService.state(table({ currentStatus: { code: 'RESERVED' }, onHold: false })),
    ).toBe('OPEN');
    // The sweep hasn't flipped the status yet, but the booking is inside the 90-minute window.
    expect(QrGuestService.state(table({ onHold: true }))).toBe('TABLE_RESERVED');
  });

  it('lets guests already eating keep ordering (an open order keeps the table Occupied)', () => {
    expect(QrGuestService.state(table({ currentStatus: { code: 'OCCUPIED' } }))).toBe('OPEN');
  });

  it('shows reserved rather than no-captain, so managers are not alerted needlessly', async () => {
    const { service, repository, notifier } = setup(
      table({ onHold: true, captain: null, captainUserId: null }),
    );
    const result = await service.resolve(TOKEN, 'ip');
    expect(result.state).toBe('TABLE_RESERVED');
    expect(repository.openNoCaptainAlert).not.toHaveBeenCalled();
    expect(notifier.noCaptainScan).not.toHaveBeenCalled();
  });

  it('refuses to join or send an order at a reserved table', async () => {
    const { service, repository } = setup(table({ onHold: true }));
    await expect(
      service.join(
        TOKEN,
        { name: 'Riya', phone: '+919876543210', verificationToken: 'v'.repeat(43) },
        'ip',
      ),
    ).rejects.toThrow('This table is reserved');
    await expect(
      service.submitRound(TOKEN, SECRET, {
        idempotencyKey: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.createRound).not.toHaveBeenCalled();
  });
});

describe('QrGuestService.resolve', () => {
  it('shows the current captain by first name (not encoded in the QR)', async () => {
    const { service } = setup();
    const result = await service.resolve(TOKEN, '1.2.3.4');
    expect(result).toMatchObject({ state: 'OPEN', captainName: 'Arjun' });
    expect(result.restaurant).toMatchObject({ initials: 'SR', brandColor: '#B3401C' });
  });

  it('opens one no-captain alert and notifies managers only when it is new', async () => {
    const { service, repository, notifier } = setup(table({ captain: null, captainUserId: null }));
    await service.resolve(TOKEN, 'ip');
    expect(notifier.noCaptainScan).toHaveBeenCalledTimes(1);
    repository.openNoCaptainAlert.mockResolvedValue(false);
    await service.resolve(TOKEN, 'ip');
    expect(notifier.noCaptainScan).toHaveBeenCalledTimes(1);
  });

  it('is rate limited per IP', async () => {
    const { service, rateLimit } = setup();
    await service.resolve(TOKEN, '9.9.9.9');
    expect(rateLimit.consume).toHaveBeenCalledWith('QR_RESOLVE_MINUTE', 'ip:9.9.9.9', 60, 60_000);
  });
});

describe('QrGuestService guest authentication', () => {
  it('rejects a missing secret', async () => {
    const { service } = setup();
    await expect(service.session(TOKEN, undefined)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a secret that belongs to another table or restaurant', async () => {
    const { service, repository } = setup();
    repository.findGuestBySecret.mockResolvedValue({
      guestId: 'g9',
      sessionId: 's9',
      restaurantId: 'other-tenant',
      tableId: 't7',
      displayName: 'Eve',
      sessionStatus: 'OPEN',
      closedAt: null,
    });
    await expect(service.session(TOKEN, SECRET)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repository.findGuestBySecret).toHaveBeenCalledWith(hashGuestSecret(SECRET));
  });

  it('ends a closed visit after its grace period', async () => {
    const { service, repository } = setup();
    repository.findGuestBySecret.mockResolvedValue({
      guestId: 'g1',
      sessionId: 's1',
      restaurantId: 'r1',
      tableId: 't7',
      displayName: 'Riya',
      sessionStatus: 'CLOSED',
      closedAt: new Date(Date.now() - 3 * 60 * 60_000),
    });
    await expect(service.session(TOKEN, SECRET)).rejects.toBeInstanceOf(GoneException);
  });
});

describe('QrGuestService after a table move (REST-118)', () => {
  it('sends a phone of the moved session to the new table instead of logging it out', async () => {
    const { service, repository } = setup();
    repository.findGuestBySecret.mockResolvedValue({
      guestId: 'g1',
      sessionId: 's1',
      restaurantId: 'r1',
      tableId: 't9',
      table: { qrToken: 'new-token', tableNumber: 'T9' },
      displayName: 'Riya',
      sessionStatus: 'OPEN',
      closedAt: null,
    });
    const error = await service.session(TOKEN, SECRET).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'QR_TABLE_MOVED',
      movedTo: { token: 'new-token', tableNumber: 'T9' },
    });
  });

  it('never reveals another restaurant table to a foreign secret', async () => {
    const { service, repository } = setup();
    repository.findGuestBySecret.mockResolvedValue({
      guestId: 'g9',
      sessionId: 's9',
      restaurantId: 'other-tenant',
      tableId: 't9',
      table: { qrToken: 'secret-token', tableNumber: 'T9' },
      displayName: 'Eve',
      sessionStatus: 'OPEN',
      closedAt: null,
    });
    await expect(service.session(TOKEN, SECRET)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('QrGuestService.submitRound', () => {
  it('prices from the menu, routes to the table captain and notifies only them', async () => {
    const { service, repository, notifier, escalation } = setup();
    await service
      .submitRound(TOKEN, SECRET, { idempotencyKey: '7c9e6679-7425-40de-944b-e07fc1f90ae7' })
      .catch(() => undefined);
    const created = repository.createRound.mock.calls[0][1];
    expect(created.ownerCaptainUserId).toBe('arjun');
    expect(created.subtotal.toFixed(2)).toBe('640.00');
    expect(created.items[0].unitPrice.toFixed(2)).toBe('320.00');
    expect(created.escalateAt.getTime() - created.submittedAt.getTime()).toBe(3 * 60_000);
    expect(notifier.roundSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({ captainUserId: 'arjun', total: '672.00', itemCount: 2 }),
    );
    expect(escalation.sweep).not.toHaveBeenCalled();
  });

  it('escalates straight to managers when the captain is unavailable', async () => {
    const away = table({
      captain: {
        id: 'arjun',
        name: 'Arjun',
        status: 'ACTIVE',
        lastSeenAt: new Date(Date.now() - 60 * 60_000),
      },
    });
    const { service, repository, escalation } = setup(away);
    await service
      .submitRound(TOKEN, SECRET, { idempotencyKey: '7c9e6679-7425-40de-944b-e07fc1f90ae7' })
      .catch(() => undefined);
    const created = repository.createRound.mock.calls[0][1];
    expect(created.escalateAt.getTime()).toBe(created.submittedAt.getTime());
    expect(escalation.sweep).toHaveBeenCalledWith('r1');
  });

  it('is idempotent: a repeated key creates nothing and notifies nobody', async () => {
    const { service, repository, notifier } = setup();
    repository.findRoundByIdempotencyKey.mockResolvedValue({ id: 'round-1' });
    await service
      .submitRound(TOKEN, SECRET, { idempotencyKey: '7c9e6679-7425-40de-944b-e07fc1f90ae7' })
      .catch(() => undefined);
    expect(repository.createRound).not.toHaveBeenCalled();
    expect(notifier.roundSubmitted).not.toHaveBeenCalled();
  });

  it('refuses sold-out dishes and tables without a captain', async () => {
    const { service, repository } = setup();
    repository.findCartForSubmit.mockResolvedValue([
      {
        id: 'c1',
        menuItemId: 'm1',
        quantity: 1,
        specialInstructions: null,
        addedByGuestId: 'g1',
        menuItem: {
          price: new Prisma.Decimal('100'),
          isAvailable: false,
          isActive: true,
          name: 'Hara Bhara Kebab',
          restaurantId: 'r1',
          ...SET_UP,
        },
      },
    ]);
    await expect(
      service.submitRound(TOKEN, SECRET, {
        idempotencyKey: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      }),
    ).rejects.toThrow('Hara Bhara Kebab is sold out today');
    const blocked = setup(table({ captain: null, captainUserId: null }));
    await expect(
      blocked.service.submitRound(TOKEN, SECRET, {
        idempotencyKey: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a dish that is not set up yet (REST-102)', async () => {
    const { service, repository } = setup();
    repository.findCartForSubmit.mockResolvedValue([
      {
        id: 'c1',
        menuItemId: 'm1',
        quantity: 1,
        specialInstructions: null,
        addedByGuestId: 'g1',
        menuItem: {
          price: new Prisma.Decimal('240'),
          isAvailable: true,
          isActive: true,
          name: 'Chef Special',
          restaurantId: 'r1',
          ...SET_UP,
          recipeSource: 'AI_DRAFT' as const,
        },
      },
    ]);
    await expect(
      service.submitRound(TOKEN, SECRET, {
        idempotencyKey: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      }),
    ).rejects.toThrow('Chef Special is sold out today');
    expect(repository.createRound).not.toHaveBeenCalled();
  });
});

describe('QrGuestService.requestPayment', () => {
  it("never lets a guest act on someone else's share", async () => {
    const { service, repository } = setup();
    repository.findShareForGuest.mockResolvedValue({
      id: 'sh1',
      status: 'UNPAID',
      guestId: 'g2',
      amount: new Prisma.Decimal(491),
    });
    await expect(
      service.requestPayment(TOKEN, SECRET, 'sh1', { method: 'UPI' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.requestSharePayment).not.toHaveBeenCalled();
  });

  it('still asks the captain to collect an existing share with bill splitting off', async () => {
    const { service, repository, notifier } = setup();
    repository.findSessionView.mockResolvedValue({
      id: 's1',
      status: 'OPEN',
      guests: [],
      rounds: [],
      cartItems: [],
      order: null,
    });
    repository.findShareForGuest.mockResolvedValue({
      id: 'sh1',
      status: 'UNPAID',
      guestId: null,
      amount: new Prisma.Decimal(491),
    });
    await expect(
      service.requestPayment(TOKEN, SECRET, 'sh1', { method: 'UPI' }),
    ).resolves.toMatchObject({ splitBillsEnabled: false });
    expect(repository.requestSharePayment).toHaveBeenCalledWith({}, 'sh1', 'g1', 'UPI', 'Riya');
    expect(notifier.toCaptain).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'payment',
        captainUserId: 'arjun',
        body: 'Riya wants to pay ₹491 by UPI.',
      }),
    );
  });
});

describe('QrGuestService.requestBill (only once everything is served)', () => {
  type Kot = { status: 'PENDING' | 'PREPARING' | 'READY' | 'COMPLETED'; voidedAt?: Date };
  const round = (status: 'AWAITING_APPROVAL' | 'APPROVED' | 'REJECTED', kots: Kot[] = []) => ({
    status,
    escalatedAt: null,
    submittedAt: new Date(),
    reassignedFromUserId: null,
    items: [],
    kots,
  });
  const served = round('APPROVED', [{ status: 'COMPLETED' }]);
  const retired = { status: 'PENDING', voidedAt: new Date() } as const;

  function withRounds(rounds: ReturnType<typeof round>[], billRequestedAt: Date | null = null) {
    const ctx = setup();
    ctx.repository.findSessionView.mockResolvedValue({
      billRequestedAt,
      id: 's1',
      status: 'OPEN',
      rounds,
      order: {
        id: 'o1',
        bill: null,
        items: [
          {
            id: 'i1',
            quantity: 1,
            unitPrice: new Prisma.Decimal(100),
            menuItem: { name: 'Rice' },
            qrRoundItems: [],
          },
        ],
      },
      shares: [],
      cartItems: [],
      guests: [],
    });
    Object.assign(ctx.repository, { markBillRequested: jest.fn().mockResolvedValue(false) });
    return ctx as typeof ctx & {
      repository: typeof ctx.repository & { markBillRequested: jest.Mock };
    };
  }

  it.each([
    ['still in the kitchen', [round('APPROVED', [{ status: 'PREPARING' }])]],
    ['ready but not yet served', [round('APPROVED', [{ status: 'READY' }])]],
    ['approved, not started', [round('APPROVED', [{ status: 'PENDING' }])]],
    ['served, with another round awaiting approval', [served, round('AWAITING_APPROVAL')]],
    [
      'served, with another round still cooking',
      [served, round('APPROVED', [{ status: 'PREPARING' }])],
    ],
  ])('refuses while a round is %s', async (_label, rounds) => {
    const { service, repository } = withRounds(rounds);
    await expect(service.requestBill(TOKEN, SECRET)).rejects.toBeInstanceOf(ConflictException);
    expect(repository.markBillRequested).not.toHaveBeenCalled();
  });

  it('allows it once every round is served (rejected rounds do not count)', async () => {
    const { service, repository } = withRounds([served, round('REJECTED')]);
    await expect(service.requestBill(TOKEN, SECRET)).resolves.toMatchObject({ allServed: true });
    expect(repository.markBillRequested).toHaveBeenCalledWith('r1', 's1');
  });

  it('enables bill requests for a served round alongside fully or partially voided tickets', async () => {
    const { service, repository } = withRounds([
      round('APPROVED', [{ status: 'COMPLETED' }, retired]),
      round('APPROVED', [retired]),
    ]);
    await expect(service.requestBill(TOKEN, SECRET)).resolves.toMatchObject({ allServed: true });
    expect(repository.markBillRequested).toHaveBeenCalledWith('r1', 's1');
  });

  it('keeps letting guests reopen a bill they already asked for', async () => {
    const { service, repository } = withRounds(
      [served, round('AWAITING_APPROVAL')],
      new Date('2026-12-04T12:00:00Z'),
    );
    await service.requestBill(TOKEN, SECRET).catch(() => undefined);
    expect(repository.markBillRequested).toHaveBeenCalled();
  });
});

describe('QrGuestService.split (paise-exact shares)', () => {
  const ids = [
    '00000000-0000-4000-8000-00000000000a',
    '00000000-0000-4000-8000-00000000000b',
    '00000000-0000-4000-8000-00000000000c',
  ] as const;
  const line = (id: string, price: string) => ({
    id,
    quantity: 1,
    unitPrice: new Prisma.Decimal(price),
    menuItem: { name: `Dish ${id.slice(-1)}` },
    qrRoundItems: [],
  });
  const view = (
    items: ReturnType<typeof line>[],
    shares: unknown[] = [],
    splitMode: 'EQUAL' | null = null,
  ) => ({
    id: 's1',
    status: 'OPEN',
    splitMode,
    cartItems: [],
    rounds: [],
    guests: [
      { id: 'g1', displayName: 'Riya' },
      { id: 'g2', displayName: 'Kabir' },
    ],
    order: { id: 'o1', items, kots: [{ status: 'COMPLETED' }], bill: null },
    shares,
  });

  function splitSetup(session: unknown, splitBillsEnabled = true) {
    const context = table();
    context.restaurant.qrSplitBillsEnabled = splitBillsEnabled;
    const base = setup(context);
    Object.assign(base.repository, {
      findSessionView: jest.fn().mockResolvedValue(session),
      replaceMyShare: jest.fn(),
      replaceUnpaidShares: jest.fn(),
    });
    return base as typeof base & {
      repository: { replaceMyShare: jest.Mock; replaceUnpaidShares: jest.Mock };
    };
  }

  const disabledSplitRequests: QrSplitRequest[] = [
    { mode: 'EQUAL', people: 2 },
    { mode: 'BY_ITEM', items: [{ orderItemId: ids[0], quantity: 1 }] },
    { mode: 'CUSTOM', amount: '25.00' },
  ];

  it.each(disabledSplitRequests)('rejects $mode when bill splitting is off', async (input) => {
    const { service, repository } = splitSetup(view([line(ids[0], '250')]), false);

    await expect(service.split(TOKEN, SECRET, input)).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.withLockedSession).not.toHaveBeenCalled();
  });

  it('allows full payment when the restaurant has turned off bill splitting', async () => {
    const { service, repository } = splitSetup(view([line(ids[0], '250')]), false);

    await expect(service.split(TOKEN, SECRET, { mode: 'FULL' })).resolves.toMatchObject({
      splitBillsEnabled: false,
    });
    expect(repository.replaceUnpaidShares).toHaveBeenCalledWith({}, 'r1', 's1', 'FULL', [
      { label: 'Riya', amount: new Prisma.Decimal('262.50'), guestId: 'g1' },
    ]);
  });

  it('keeps existing unpaid shares when someone tries to replace them with a full payment', async () => {
    const { service, repository } = splitSetup(
      view([line(ids[0], '250')], [{ status: 'UNPAID' }], 'EQUAL'),
      false,
    );

    await expect(service.split(TOKEN, SECRET, { mode: 'FULL' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repository.replaceUnpaidShares).not.toHaveBeenCalled();
  });

  it('splits ₹262.50 equally into ₹131.25 shares, not whole rupees', async () => {
    const { service, repository } = splitSetup(view([line(ids[0], '250')]));
    await service.split(TOKEN, SECRET, { mode: 'EQUAL', people: 2 }).catch(() => undefined);
    const shares = repository.replaceUnpaidShares.mock.calls[0]?.[4] as {
      amount: Prisma.Decimal;
    }[];
    expect(shares.map((share) => share.amount.toFixed(2))).toEqual(['131.25', '131.25']);
  });

  it('gives the last by-item claim what is left, so shares add up to the bill', async () => {
    // 3 × ₹33.33 = ₹99.99 + 5% GST ₹5.00 = ₹104.99. Each dish alone scales to ₹35.00, so three
    // proportional shares would come to ₹105.00 and the bill could never be settled.
    const claimed = (id: string, guestId: string) => ({
      id: `sh-${guestId}`,
      guestId,
      status: 'UNPAID',
      amount: new Prisma.Decimal('35.00'),
      paidAmount: null,
      claimedItems: [{ orderItemId: id, quantity: 1 }],
    });
    const { service, repository } = splitSetup(
      view(
        ids.map((id) => line(id, '33.33')),
        [claimed(ids[0], 'g2'), claimed(ids[1], 'g3')],
      ),
    );
    await service
      .split(TOKEN, SECRET, { mode: 'BY_ITEM', items: [{ orderItemId: ids[2], quantity: 1 }] })
      .catch(() => undefined);
    const share = repository.replaceMyShare.mock.calls[0]?.[5] as { amount: Prisma.Decimal };
    expect(share.amount.toFixed(2)).toBe('34.99');
  });

  it('will not let a guest claim units that were voided after sending (REST-115)', async () => {
    const voided = { ...line(ids[0], '100'), quantity: 2, voidedQuantity: 1 };
    const { service, repository } = splitSetup(view([voided]));
    await expect(
      service.split(TOKEN, SECRET, {
        mode: 'BY_ITEM',
        items: [{ orderItemId: ids[0], quantity: 2 }],
      }),
    ).rejects.toThrow('Someone else already picked');
    expect(repository.replaceMyShare).not.toHaveBeenCalled();
  });

  it('lets a guest claim the remaining active unit of a partly voided dish', async () => {
    const voided = { ...line(ids[0], '100'), quantity: 2, voidedQuantity: 1 };
    const { service, repository } = splitSetup(view([voided]));
    await service
      .split(TOKEN, SECRET, { mode: 'BY_ITEM', items: [{ orderItemId: ids[0], quantity: 1 }] })
      .catch(() => undefined);
    expect(repository.replaceMyShare).toHaveBeenCalled();
  });

  it('keeps a proportional by-item amount while dishes are still unclaimed', async () => {
    const { service, repository } = splitSetup(view(ids.map((id) => line(id, '33.33'))));
    await service
      .split(TOKEN, SECRET, { mode: 'BY_ITEM', items: [{ orderItemId: ids[0], quantity: 1 }] })
      .catch(() => undefined);
    const share = repository.replaceMyShare.mock.calls[0]?.[5] as { amount: Prisma.Decimal };
    expect(share.amount.toFixed(2)).toBe('35.00');
  });
});

describe('QrGuestService phone verification (REST-116)', () => {
  const JOIN = { name: 'Riya', phone: '+919876543210', verificationToken: 'v'.repeat(43) };

  it('spends a QR_GUEST_JOIN proof for this restaurant on every join', async () => {
    const { service, phoneVerification } = setup(table());
    await service.join(TOKEN, JOIN, 'ip');
    expect(phoneVerification.consumeIn).toHaveBeenCalledWith(
      expect.anything(),
      { purpose: 'QR_GUEST_JOIN', restaurantId: 'r1' },
      '+919876543210',
      JOIN.verificationToken,
      'verificationToken',
    );
  });

  it('does not join when the proof is refused', async () => {
    const { service, phoneVerification, notifier } = setup(table());
    phoneVerification.consumeIn.mockRejectedValue(new Error('verify first'));
    await expect(service.join(TOKEN, JOIN, 'ip')).rejects.toThrow('verify first');
    expect(notifier.live).not.toHaveBeenCalled();
  });

  it('sends join codes only while the table takes orders, scoped to its restaurant', async () => {
    const open = setup(table());
    await open.service.sendJoinOtp(TOKEN, { phone: '+919876543210' }, '9.9.9.9');
    expect(open.phoneVerification.send).toHaveBeenCalledWith(
      { purpose: 'QR_GUEST_JOIN', restaurantId: 'r1' },
      '+919876543210',
      { ip: '9.9.9.9' },
    );

    const reserved = setup(table({ onHold: true }));
    await expect(
      reserved.service.sendJoinOtp(TOKEN, { phone: '+919876543210' }, '9.9.9.9'),
    ).rejects.toThrow('This table is reserved');
    expect(reserved.phoneVerification.send).not.toHaveBeenCalled();
  });
});
