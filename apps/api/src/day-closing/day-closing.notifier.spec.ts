import type { DayClosingRecord } from '@rms/api-contract';
import { Prisma } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import type { NotificationsService } from '../notifications/notifications.service';
import type { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import { EMPTY_ATTENTION, EMPTY_TOTALS } from './day-closing.mapper';
import {
  attentionLine,
  DayClosingNotifier,
  formatCashVariance,
  summaryVariables,
} from './day-closing.notifier';
import type { DayClosingRepository, RestaurantDayContext } from './day-closing.repository';

const actor = { userId: 'u1', restaurantId: 'r1' } as unknown as Actor;

const restaurant: RestaurantDayContext = {
  name: 'Spice Garden',
  timezone: 'Asia/Kolkata',
  currency: 'INR',
  cutoffMinute: 240,
  varianceAlert: new Prisma.Decimal(100),
  whatsAppSummaryEnabled: true,
};

function record(overrides: Partial<DayClosingRecord> = {}): DayClosingRecord {
  return {
    id: 'dc1',
    businessDate: '2026-12-13',
    status: 'CLOSED',
    openedAt: '2026-12-12T22:30:00.000Z',
    closedAt: '2026-12-13T23:00:00.000Z',
    closedBy: { id: 'u1', name: 'Asha' },
    expectedCash: '500.00',
    countedCash: '380.00',
    cashVariance: '-120.00',
    totals: {
      ...EMPTY_TOTALS,
      bills: { ...EMPTY_TOTALS.bills, paidCount: 62, total: '48250.00', gst: '2297.62' },
      methods: { CASH: '21400.00', CARD: '9850.00', UPI: '17000.00' },
    },
    attention: {
      ...EMPTY_ATTENTION,
      lossFlags: { ...EMPTY_ATTENTION.lossFlags, total: 1 },
      openLossCases: 1,
      wasteNeedsReview: 1,
    },
    notes: null,
    forceClosed: false,
    overrideReason: null,
    carriedOrders: 0,
    carriedBills: 0,
    legacy: false,
    reopenedAt: null,
    reopenedBy: null,
    reopenReason: null,
    restaurantName: 'Spice Garden',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    ...overrides,
  };
}

const recipients = [
  { userId: 'a', name: 'Owner', phone: '+919800000001' },
  { userId: 'b', name: 'Manager', phone: '+919800000002' },
];

function setup(options: { enabled?: boolean; send?: jest.Mock } = {}) {
  const notifications = {
    usersWith: jest.fn().mockResolvedValue(['a', 'b', 'u1']),
    deliver: jest.fn().mockResolvedValue(undefined),
  };
  const repository = { whatsAppRecipients: jest.fn().mockResolvedValue(recipients) };
  const whatsApp = {
    sendDayClosingSummary:
      options.send ??
      jest.fn().mockResolvedValue({
        metaMessageId: 'wamid.1',
        senderReason: null,
        templateName: 'restro_day_closing_summary',
      }),
  };
  const waRepository = { createMessage: jest.fn().mockResolvedValue({}) };
  const notifier = new DayClosingNotifier(
    notifications as unknown as NotificationsService,
    repository as unknown as DayClosingRepository,
    whatsApp as unknown as WhatsAppService,
    waRepository as unknown as WhatsAppSettingsRepository,
  );
  const context = { ...restaurant, whatsAppSummaryEnabled: options.enabled ?? true };
  return { notifier, notifications, repository, whatsApp, waRepository, context };
}

describe('DayClosingNotifier in-app notification', () => {
  it('notifies everyone who can manage day closing and links to the page', async () => {
    const { notifier, notifications, context } = setup({ enabled: false });
    await notifier.closed(actor, record(), context);
    expect(notifications.usersWith).toHaveBeenCalledWith('r1', 'day-closing:manage');
    expect(notifications.deliver).toHaveBeenCalledWith(
      'r1',
      ['a', 'b', 'u1'],
      expect.objectContaining({ type: 'DAY_CLOSED', entity: 'DAY_CLOSING', entityId: 'dc1' }),
      expect.objectContaining({ url: '/day-closing' }),
    );
  });

  it('never throws when the notification fails, and still sends WhatsApp', async () => {
    const { notifier, notifications, whatsApp, context } = setup();
    notifications.deliver.mockRejectedValue(new Error('push down'));
    await expect(notifier.closed(actor, record(), context)).resolves.toBeUndefined();
    expect(whatsApp.sendDayClosingSummary).toHaveBeenCalledTimes(2);
  });
});

describe('DayClosingNotifier WhatsApp summary', () => {
  it('sends nothing when the restaurant switch is off', async () => {
    const { notifier, repository, whatsApp, context } = setup({ enabled: false });
    await notifier.closed(actor, record(), context);
    expect(repository.whatsAppRecipients).not.toHaveBeenCalled();
    expect(whatsApp.sendDayClosingSummary).not.toHaveBeenCalled();
  });

  it('sends one summary per recipient and logs each message', async () => {
    const { notifier, whatsApp, waRepository, context } = setup();
    await notifier.closed(actor, record(), context);
    expect(whatsApp.sendDayClosingSummary).toHaveBeenCalledTimes(2);
    expect(whatsApp.sendDayClosingSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        restaurantId: 'r1',
        userId: 'a',
        toPhone: '+919800000001',
        businessDate: '2026-12-13',
        closedAt: new Date('2026-12-13T23:00:00.000Z'),
      }),
    );
    expect(waRepository.createMessage).toHaveBeenCalledTimes(2);
    expect(waRepository.createMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        sender: 'RESTRO',
        toPhone: '+919800000001',
        metaMessageId: 'wamid.1',
        templateName: 'restro_day_closing_summary',
        status: 'SENT',
      }),
    );
  });

  it('records a missing Meta template as a failed message with its reason', async () => {
    const send = jest.fn().mockResolvedValue({
      metaMessageId: null,
      senderReason: 'Template not approved yet',
      templateName: 'restro_day_closing_summary',
    });
    const { notifier, waRepository, context } = setup({ send });
    await notifier.closed(actor, record(), context);
    expect(waRepository.createMessage).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'FAILED', failReason: 'Template not approved yet' }),
    );
  });

  it('keeps going when one send throws', async () => {
    const send = jest.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({
      metaMessageId: 'wamid.2',
      senderReason: null,
      templateName: 'restro_day_closing_summary',
    });
    const { notifier, waRepository, context } = setup({ send });
    await expect(notifier.closed(actor, record(), context)).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
    expect(waRepository.createMessage).toHaveBeenCalledTimes(1);
  });

  it('gives a re-close a different key input than the first close', async () => {
    const { notifier, whatsApp, context } = setup();
    await notifier.closed(actor, record(), context);
    await notifier.closed(actor, record({ closedAt: '2026-12-14T00:10:00.000Z' }), context);
    const closedAts = whatsApp.sendDayClosingSummary.mock.calls.map(
      ([params]: [{ closedAt: Date }]) => params.closedAt.getTime(),
    );
    expect(new Set(closedAts).size).toBe(2);
  });

  it('never throws when finding recipients fails', async () => {
    const { notifier, repository, context } = setup();
    repository.whatsAppRecipients.mockRejectedValue(new Error('db'));
    await expect(notifier.closed(actor, record(), context)).resolves.toBeUndefined();
  });
});

describe('summary text', () => {
  it('builds single-line variables with no staff names', () => {
    const variables = summaryVariables(record(), 'Spice Garden');
    expect(variables).toEqual({
      restaurantName: 'Spice Garden',
      businessDate: '13 Dec 2026',
      totalSales: '48,250.00',
      paidBills: '62',
      cash: '21,400.00',
      card: '9,850.00',
      upi: '17,000.00',
      gst: '2,297.62',
      cashVariance: '₹120.00 short',
      attentionLine: '3 flags need review (2 loss, 1 waste)',
    });
    for (const value of Object.values(variables)) expect(value).not.toMatch(/[\n\r]/);
    expect(JSON.stringify(variables)).not.toContain('Asha');
  });

  it('describes variances and flags', () => {
    expect(formatCashVariance(null)).toBe('No difference');
    expect(formatCashVariance('0.00')).toBe('No difference');
    expect(formatCashVariance('80.00')).toBe('₹80.00 over');
    expect(attentionLine(EMPTY_ATTENTION)).toBe('No flags');
    expect(attentionLine({ ...EMPTY_ATTENTION, cashVarianceAlert: true })).toBe(
      '1 flag needs review (1 cash variance)',
    );
    expect(attentionLine({ ...EMPTY_ATTENTION, carriedOrders: 2, carriedBills: 1 })).toBe(
      '3 flags need review (3 carried forward)',
    );
  });
});
