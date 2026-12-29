import type { ConfigService } from '@nestjs/config';

import type { EmailService } from '../email/email.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { InvoicesService } from './invoices.service';
import { PlanMessagesService } from './plan-messages.service';
import { reminderMilestone } from './reminder-milestone';
import { SubscriptionReminderService } from './subscription-reminder.service';
import type { ExpiringRecord, SubscriptionsRepository } from './subscriptions.repository';
import type { SubscriptionsService } from './subscriptions.service';

const NOW = new Date('2027-01-01T06:00:00Z');
const inDays = (days: number): Date => new Date(NOW.getTime() + days * 86_400_000);

const record = (overrides: Partial<ExpiringRecord> = {}): ExpiringRecord => ({
  status: 'ACTIVE',
  trialEndsAt: null,
  currentPeriodEnd: inDays(6.5),
  graceUntil: null,
  fullLockAt: null,
  package: { name: 'Gold' },
  restaurant: {
    id: 'r1',
    name: 'Spice Hub',
    timezone: 'Asia/Kolkata',
    dayClosingCutoffMinute: 240,
    users: [{ id: 'owner', name: 'Asha', email: 'asha@example.test', phone: null }],
  },
  ...overrides,
});

function setup(
  records: ExpiringRecord[],
  { ended = [], told = [] }: { ended?: ExpiringRecord[]; told?: ExpiringRecord[] } = {},
) {
  const claimed = new Set<string>();
  const repository = {
    findExpiring: jest.fn().mockResolvedValue(records),
    findEnded: () => Promise.resolve(ended),
    findToldAboutFullLock: () => Promise.resolve(told),
    claimReminder: jest.fn((id: string, end: Date, days: number) => {
      const key = `${id}|${end.getTime()}|${days}`;
      if (claimed.has(key)) return Promise.resolve(false);
      claimed.add(key);
      return Promise.resolve(true);
    }),
  };
  const email = { send: jest.fn().mockResolvedValue(undefined), hasTemplate: jest.fn(() => true) };
  const notifications = { deliver: jest.fn().mockResolvedValue(undefined) };
  const service = new SubscriptionReminderService(
    repository as unknown as SubscriptionsRepository,
    {} as SubscriptionsService,
    new PlanMessagesService(
      notifications as unknown as NotificationsService,
      email as unknown as EmailService,
      { getOrThrow: () => 'https://app.example.test' } as unknown as ConfigService,
    ),
    {} as InvoicesService,
  );
  return { service, repository, email, notifications };
}

describe('reminderMilestone', () => {
  it.each([
    [7.5, null],
    [7, 7],
    [3.5, 7],
    [2.5, 3],
    [0.5, 1],
    [0, null],
  ])('%d days left', (days, expected) => {
    expect(reminderMilestone(inDays(days), NOW, [7, 3, 1])).toBe(expected);
  });
});

describe('SubscriptionReminderService', () => {
  it('still alerts in the app while the email has no Brevo template', async () => {
    const { service, email, notifications } = setup([record()]);
    email.hasTemplate.mockReturnValue(false);
    await service.sendDue(NOW);
    expect(notifications.deliver).toHaveBeenCalledTimes(1);
    expect(email.send).not.toHaveBeenCalled();
  });

  it('sends one email and one alert per milestone, however often it runs', async () => {
    const { service, email, notifications } = setup([record()]);
    await expect(service.sendDue(NOW)).resolves.toBe(1);
    await expect(service.sendDue(inDays(0.1))).resolves.toBe(0);
    expect(email.send).toHaveBeenCalledTimes(1);
    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'SUBSCRIPTION_EXPIRING',
        variables: expect.objectContaining({
          plan: 'Gold plan',
          endsOn: '7 Jan 2027',
          daysLeft: 7,
          plansUrl: 'https://app.example.test/restaurant/settings/plans',
        }),
      }),
    );
    expect(notifications.deliver).toHaveBeenCalledTimes(1);

    await expect(service.sendDue(inDays(4))).resolves.toBe(1);
    await expect(service.sendDue(inDays(6))).resolves.toBe(1);
    expect(notifications.deliver).toHaveBeenCalledTimes(3);
  });

  it('reminds a trial at 3 days, not 7', async () => {
    const trial = (days: number): ExpiringRecord =>
      record({ status: 'TRIALING', currentPeriodEnd: null, trialEndsAt: inDays(days) });
    await expect(setup([trial(6)]).service.sendDue(NOW)).resolves.toBe(0);
    const { service, notifications } = setup([trial(2.5)]);
    await expect(service.sendDue(NOW)).resolves.toBe(1);
    expect(notifications.deliver.mock.calls[0]?.[2]).toMatchObject({
      title: 'Your Gold trial ends on 3 Jan 2027',
      entity: 'SUBSCRIPTION',
    });
  });

  it('skips a plan with no end date (complimentary)', async () => {
    const { service, repository, email } = setup([
      record({ status: 'COMPLIMENTARY', currentPeriodEnd: null }),
    ]);
    await expect(service.sendDue(NOW)).resolves.toBe(0);
    expect(repository.claimReminder).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
  });

  it('says the restaurant is locked once, and only when it is', async () => {
    // Ended on 1 Jan at 09:06 in Kolkata, so its invoice could be paid until the 8th.
    const lapsed = record({ currentPeriodEnd: inDays(-0.1) });
    const { service, email } = setup([], { ended: [lapsed] });
    await expect(service.sendDue(NOW)).resolves.toBe(0);
    await expect(service.sendDue(inDays(7))).resolves.toBe(0);
    await expect(service.sendDue(inDays(8))).resolves.toBe(1);
    await expect(service.sendDue(inDays(9))).resolves.toBe(0);
    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'SUBSCRIPTION_ENDED',
        variables: expect.objectContaining({ plan: 'Gold plan', endedOn: '1 Jan 2027' }),
      }),
    );
  });

  it('announces the full lock once, and stays quiet about the end until then', async () => {
    const lapsed = record({ currentPeriodEnd: inDays(-30), fullLockAt: inDays(7) });
    const { service, email } = setup([], { ended: [lapsed], told: [lapsed] });
    await expect(service.sendDue(NOW)).resolves.toBe(1);
    await expect(service.sendDue(inDays(1))).resolves.toBe(0);
    expect(email.send.mock.calls[0]?.[0]).toMatchObject({
      template: 'SUBSCRIPTION_LOCK_NOTICE',
      variables: { locksOn: '8 Jan 2027' },
    });
  });

  it('carries on when one restaurant fails', async () => {
    const other = record();
    other.restaurant = { ...other.restaurant, id: 'r2' };
    const { service, notifications } = setup([record(), other]);
    notifications.deliver.mockRejectedValueOnce(new Error('boom'));
    await expect(service.sendDue(NOW)).resolves.toBe(1);
  });
});
