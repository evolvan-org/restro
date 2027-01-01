import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { termEnd } from '@rms/entitlements';

import { planAccess } from '../common/auth/plan-access';
import { usesTestTerms } from '../common/billing/billing-terms';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { InvoicesService } from './invoices.service';
import { lastDayOf, planDate, PlanMessagesService } from './plan-messages.service';
import { reminderMilestone } from './reminder-milestone';
import { type ExpiringRecord, SubscriptionsRepository } from './subscriptions.repository';
import { SubscriptionsService } from './subscriptions.service';

const RUN_INTERVAL_MS = 60 * 60_000;
const TEST_RUN_INTERVAL_MS = 20_000;
const DAY_MS = 24 * 60 * 60_000;
const TERM_MILESTONES = [1, 3, 7] as const;
const TRIAL_MILESTONES = [1, 3] as const;
/** Keys of the messages that aren't a countdown, in the same table. */
const ENDED = 0;
const FULL_LOCK_NOTICE = -1;

/**
 * Hourly plan housekeeping: puts paid-for smaller plans in place once the old term ends, sends
 * invoices, and tells owners before a trial or year ends and once it has locked the restaurant. Locking itself
 * needs no job; it is read from dates.
 */
@Injectable()
export class SubscriptionReminderService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SubscriptionReminderService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly repository: SubscriptionsRepository,
    private readonly subscriptions: SubscriptionsService,
    private readonly messages: PlanMessagesService,
    private readonly invoices: InvoicesService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(
      () => void this.run(),
      usesTestTerms() ? TEST_RUN_INTERVAL_MS : RUN_INTERVAL_MS,
    );
    this.timer.unref();
    void this.run();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async run(): Promise<void> {
    try {
      const applied = await this.subscriptions.applyPaidChanges();
      if (applied) this.logger.log(`Applied ${applied} paid plan change(s)`);
    } catch (error) {
      this.logger.error('Applying paid plan changes failed', errorDiagnostics(error));
    }
    try {
      await this.invoices.run();
    } catch (error) {
      this.logger.error('Plan invoicing run failed', errorDiagnostics(error));
    }
    try {
      const sent = await this.sendDue();
      if (sent) this.logger.log(`Sent ${sent} plan message(s)`);
    } catch (error) {
      this.logger.error('Plan reminder run failed', errorDiagnostics(error));
    }
  }

  async sendDue(now = new Date()): Promise<number> {
    const expiring = await this.repository.findExpiring(now, {
      termBefore: new Date(now.getTime() + Math.max(...TERM_MILESTONES) * DAY_MS),
      trialBefore: new Date(now.getTime() + Math.max(...TRIAL_MILESTONES) * DAY_MS),
    });
    return (
      (await this.each(expiring, (record) => this.remind(record, now))) +
      (await this.each(await this.repository.findToldAboutFullLock(now), (record) =>
        this.announceFullLock(record),
      )) +
      (await this.each(await this.repository.findEnded(now), (record) =>
        this.tellLocked(record, now),
      ))
    );
  }

  /** How many were sent. One restaurant's failure doesn't hold back the others. */
  private async each(
    records: ExpiringRecord[],
    send: (record: ExpiringRecord) => Promise<boolean>,
  ): Promise<number> {
    let sent = 0;
    for (const record of records) {
      try {
        if (record.restaurant.users.length > 0 && (await send(record))) sent += 1;
      } catch (error) {
        this.logger.error('Plan message failed', {
          restaurantId: record.restaurant.id,
          ...errorDiagnostics(error),
        });
      }
    }
    return sent;
  }

  private async remind(record: ExpiringRecord, now: Date): Promise<boolean> {
    const { restaurant } = record;
    const isTrial = record.status === 'TRIALING';
    const endsAt = termEnd(record);
    if (!endsAt) return false;
    const milestone = reminderMilestone(endsAt, now, isTrial ? TRIAL_MILESTONES : TERM_MILESTONES);
    if (milestone === null) return false;
    // Claimed before sending: a reminder may be lost in a crash, but is never sent twice.
    if (!(await this.repository.claimReminder(restaurant.id, endsAt, milestone))) return false;

    const endsOn = planDate(lastDayOf(endsAt), restaurant.timezone);
    const plan = planName(record);
    await this.messages.send(
      restaurant,
      {
        title: `Your ${plan} ends on ${endsOn}`,
        body: `Your ${isTrial ? 'first' : 'next'} invoice comes after that, with 7 days to pay it.`,
        tag: 'subscription-expiring',
      },
      {
        template: 'SUBSCRIPTION_EXPIRING',
        variables: {
          plan,
          endsOn,
          daysLeft: Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS),
        },
        key: `${endsAt.getTime()}-${milestone}`,
      },
    );
    return true;
  }

  private async tellLocked(record: ExpiringRecord, now: Date): Promise<boolean> {
    const { restaurant } = record;
    const endsAt = termEnd(record);
    if (!endsAt || planAccess(record, now).lock !== 'FULL') return false;
    if (!(await this.repository.claimReminder(restaurant.id, endsAt, ENDED))) return false;
    const plan = planName(record);
    await this.messages.send(
      restaurant,
      {
        title: `Your ${plan} has ended`,
        body: 'Its invoice was not paid, so Restro is locked for your whole team. Your data is safe. Pay to unlock it.',
        tag: 'subscription-ended',
      },
      {
        template: 'SUBSCRIPTION_ENDED',
        variables: { plan, endedOn: planDate(lastDayOf(endsAt), restaurant.timezone) },
        key: `${endsAt.getTime()}`,
      },
    );
    return true;
  }

  /** Once per restaurant that signed up when an ended plan was only read-only. */
  private async announceFullLock(record: ExpiringRecord): Promise<boolean> {
    const { restaurant, fullLockAt } = record;
    if (!fullLockAt) return false;
    if (!(await this.repository.claimReminder(restaurant.id, fullLockAt, FULL_LOCK_NOTICE))) {
      return false;
    }
    const locksOn = planDate(fullLockAt, restaurant.timezone);
    const plan = planName(record);
    await this.messages.send(
      restaurant,
      {
        title: `Plans change on ${locksOn}`,
        body: 'From then on, Restro locks completely when a trial or plan ends, instead of staying read-only.',
        tag: 'subscription-lock-notice',
      },
      {
        template: 'SUBSCRIPTION_LOCK_NOTICE',
        variables: { plan, locksOn },
        key: `${fullLockAt.getTime()}`,
      },
    );
    return true;
  }
}

/** "Gold plan" or "Gold trial". */
function planName(record: ExpiringRecord): string {
  return `${record.package.name} ${record.status === 'TRIALING' ? 'trial' : 'plan'}`;
}
