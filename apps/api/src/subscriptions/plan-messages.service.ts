import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationEntity, NotificationType } from '@rms/db';

import { EmailService } from '../email/email.service';
import type { EmailRequest } from '../email/email.types';
import { deliverBestEffort } from '../email/email-delivery';
import { NotificationsService } from '../notifications/notifications.service';
import { PLANS_PATH } from './plans-path';

export interface PlanContact {
  id: string;
  name: string;
  timezone: string;
  /** Active owners. */
  users: { id: string; name: string; email: string }[];
}

type PlanEmail = Extract<EmailRequest, { template: `SUBSCRIPTION_${string}` }>;
/** What an email needs besides the owner's name, the restaurant and the link to the plans page. */
export type PlanEmailContent = PlanEmail extends infer E
  ? E extends PlanEmail
    ? {
        template: E['template'];
        variables: Omit<E['variables'], 'name' | 'restaurantName' | 'plansUrl'>;
      }
    : never
  : never;

/** Tells a restaurant's owners about their plan: in the app and by email. */
@Injectable()
export class PlanMessagesService {
  private readonly logger = new Logger(PlanMessagesService.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  async send(
    restaurant: PlanContact,
    message: { title: string; body: string; tag: string },
    email: PlanEmailContent & { key: string },
  ): Promise<void> {
    const { title, body, tag } = message;
    await this.notifications.deliver(
      restaurant.id,
      restaurant.users.map((owner) => owner.id),
      {
        type: NotificationType.SUBSCRIPTION_EXPIRING,
        title,
        body,
        entity: NotificationEntity.SUBSCRIPTION,
        entityId: restaurant.id,
        tableId: null,
      },
      { url: PLANS_PATH, tag },
    );
    if (!this.email.hasTemplate(email.template)) return;
    const plansUrl = new URL(
      PLANS_PATH,
      this.config.getOrThrow<string>('APP_PUBLIC_URL'),
    ).toString();
    for (const owner of restaurant.users) {
      await deliverBestEffort(this.logger, { flow: tag, userId: owner.id }, () =>
        this.email.send({
          to: { email: owner.email, name: owner.name },
          template: email.template,
          variables: {
            ...email.variables,
            name: owner.name,
            restaurantName: restaurant.name,
            plansUrl,
          },
          idempotencyKey: `${tag}-${owner.id}-${email.key}`,
        } as PlanEmail),
      );
    }
  }
}

/** A moment on the last day of something that ends at `end`, which is often midnight. */
export function lastDayOf(end: Date): Date {
  return new Date(end.getTime() - 1);
}

/** "7 Jan 2027" where the restaurant is. */
export function planDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).format(date);
}
