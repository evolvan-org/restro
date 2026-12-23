import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationEntity, NotificationType } from '@rms/db';

import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { EmailService } from '../email/email.service';
import { deliverBestEffort } from '../email/email-delivery';
import { NotificationsService } from '../notifications/notifications.service';
import { type ExpiringRecord, SubscriptionsRepository } from './subscriptions.repository';
import { SubscriptionsService } from './subscriptions.service';

const RUN_INTERVAL_MS = 60 * 60_000;
/** The web app's Plans and billing page. */
const PLANS_PATH = '/restaurant/settings/plans';
const DAY_MS = 24 * 60 * 60_000;
const TERM_MILESTONES = [1, 3, 7] as const;
const TRIAL_MILESTONES = [1, 3] as const;

/** The closest milestone already reached. A missed earlier one is skipped, not sent late. */
export function reminderMilestone(
  endsAt: Date,
  now: Date,
  milestones: readonly number[],
): number | null {
  const daysLeft = (endsAt.getTime() - now.getTime()) / DAY_MS;
  if (daysLeft <= 0) return null;
  return [...milestones].sort((a, b) => a - b).find((days) => daysLeft <= days) ?? null;
}

/**
 * Hourly plan housekeeping: puts paid-for smaller plans in place once the old term ends, and
 * reminds owners before a trial or term ends. Lapsing itself needs no job; it is read from dates.
 */
@Injectable()
export class SubscriptionReminderService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SubscriptionReminderService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly repository: SubscriptionsRepository,
    private readonly subscriptions: SubscriptionsService,
    private readonly email: EmailService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.run(), RUN_INTERVAL_MS);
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
      const sent = await this.sendDue();
      if (sent) this.logger.log(`Sent ${sent} plan reminder(s)`);
    } catch (error) {
      this.logger.error('Plan reminder run failed', errorDiagnostics(error));
    }
  }

  async sendDue(now = new Date()): Promise<number> {
    const expiring = await this.repository.findExpiring(now, {
      termBefore: new Date(now.getTime() + Math.max(...TERM_MILESTONES) * DAY_MS),
      trialBefore: new Date(now.getTime() + Math.max(...TRIAL_MILESTONES) * DAY_MS),
    });
    let sent = 0;
    for (const record of expiring) {
      try {
        if (await this.remind(record, now)) sent += 1;
      } catch (error) {
        this.logger.error('Plan reminder failed', {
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
    const endsAt = isTrial ? record.trialEndsAt : record.currentPeriodEnd;
    if (!endsAt || restaurant.users.length === 0) return false;
    const milestone = reminderMilestone(endsAt, now, isTrial ? TRIAL_MILESTONES : TERM_MILESTONES);
    if (milestone === null) return false;
    // Claimed before sending: a reminder may be lost in a crash, but is never sent twice.
    if (!(await this.repository.claimReminder(restaurant.id, endsAt, milestone))) return false;

    const endsOn = new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: restaurant.timezone,
    }).format(endsAt);
    const plan = `${record.package.name} ${isTrial ? 'trial' : 'plan'}`;
    await this.notifications.deliver(
      restaurant.id,
      restaurant.users.map((owner) => owner.id),
      {
        type: NotificationType.SUBSCRIPTION_EXPIRING,
        title: `Your ${plan} ends on ${endsOn}`,
        body: `${isTrial ? 'Pick a plan' : 'Renew'} before then to keep taking orders and printing bills.`,
        entity: NotificationEntity.SUBSCRIPTION,
        entityId: restaurant.id,
        tableId: null,
      },
      { url: PLANS_PATH, tag: 'subscription-expiring' },
    );
    for (const owner of restaurant.users) {
      await deliverBestEffort(this.logger, { flow: 'plan-reminder', userId: owner.id }, () =>
        this.email.send({
          to: { email: owner.email, name: owner.name },
          template: 'SUBSCRIPTION_EXPIRING',
          variables: {
            name: owner.name,
            restaurantName: restaurant.name,
            plan,
            endsOn,
            daysLeft: Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS),
            plansUrl: new URL(
              PLANS_PATH,
              this.config.getOrThrow<string>('APP_PUBLIC_URL'),
            ).toString(),
          },
          idempotencyKey: `plan-reminder-${owner.id}-${endsAt.getTime()}-${milestone}`,
        }),
      );
    }
    return true;
  }
}
