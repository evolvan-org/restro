import { Injectable, Logger } from '@nestjs/common';
import type { DayClosingAttention, DayClosingRecord } from '@rms/api-contract';
import { NotificationEntity, NotificationType } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { NotificationsService } from '../notifications/notifications.service';
import { WhatsAppSettingsRepository } from '../restaurant/whatsapp-settings.repository';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { DayClosingSummaryVariables } from '../whatsapp/whatsapp.types';
import { DayClosingRepository, type RestaurantDayContext } from './day-closing.repository';

const rupees = (amount: string): string =>
  Number(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "No difference", "₹120.00 short" or "₹80.00 over". */
export function formatCashVariance(variance: string | null): string {
  const value = Number(variance ?? '0');
  if (!value) return 'No difference';
  return `₹${rupees(String(Math.abs(value)))} ${value < 0 ? 'short' : 'over'}`;
}

/** One short line, no names and no line breaks: "3 flags need review (2 loss, 1 waste)". */
export function attentionLine(attention: DayClosingAttention): string {
  const parts = [
    { count: attention.lossFlags.total + attention.openLossCases, label: 'loss' },
    { count: attention.wasteNeedsReview, label: 'waste' },
    { count: attention.openFoodIncidents, label: 'food incident' },
    { count: attention.cashVarianceAlert ? 1 : 0, label: 'cash variance' },
    { count: attention.carriedOrders + attention.carriedBills, label: 'carried forward' },
  ].filter((part) => part.count > 0);
  const total = parts.reduce((sum, part) => sum + part.count, 0);
  if (total === 0) return 'No flags';
  const detail = parts.map((part) => `${part.count} ${part.label}`).join(', ');
  return `${total} ${total === 1 ? 'flag needs' : 'flags need'} review (${detail})`;
}

/** The template variables: totals only, never staff names. */
export function summaryVariables(
  record: DayClosingRecord,
  restaurantName: string,
): DayClosingSummaryVariables {
  return {
    restaurantName,
    businessDate: formatDate(record.businessDate),
    totalSales: rupees(record.totals.bills.total),
    paidBills: String(record.totals.bills.paidCount),
    cash: rupees(record.totals.methods.CASH),
    card: rupees(record.totals.methods.CARD),
    upi: rupees(record.totals.methods.UPI),
    gst: rupees(record.totals.bills.gst),
    cashVariance: formatCashVariance(record.cashVariance),
    attentionLine: attentionLine(record.attention),
  };
}

/**
 * After a business day closes: the in-app notification and push for everyone who can manage day
 * closing, then the opt-in WhatsApp summary. Best-effort throughout: a failure is logged and
 * never reaches the caller, because the close has already committed.
 */
@Injectable()
export class DayClosingNotifier {
  private readonly logger = new Logger(DayClosingNotifier.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly repository: DayClosingRepository,
    private readonly whatsApp: WhatsAppService,
    private readonly waRepository: WhatsAppSettingsRepository,
  ) {}

  async closed(
    actor: Actor,
    record: DayClosingRecord,
    restaurant: RestaurantDayContext,
  ): Promise<void> {
    try {
      await this.notifyInApp(actor, record);
    } catch (error) {
      this.logger.error('Day-closing notification failed', errorDiagnostics(error));
    }
    try {
      await this.sendWhatsAppSummaries(actor, record, restaurant);
    } catch (error) {
      this.logger.error('Day-closing WhatsApp summary failed', errorDiagnostics(error));
    }
  }

  private async notifyInApp(actor: Actor, record: DayClosingRecord): Promise<void> {
    const recipients = await this.notifications.usersWith(
      actor.restaurantId,
      Permission.DAY_CLOSING_MANAGE,
    );
    await this.notifications.deliver(
      actor.restaurantId,
      recipients,
      {
        type: NotificationType.DAY_CLOSED,
        title: `Day closed · ${formatDate(record.businessDate)}`,
        body: `Sales ₹${rupees(record.totals.bills.total)} from ${record.totals.bills.paidCount} bills. Cash: ${formatCashVariance(record.cashVariance)}. ${attentionLine(record.attention)}.`,
        entity: NotificationEntity.DAY_CLOSING,
        entityId: record.id,
        tableId: null,
      },
      {
        url: '/day-closing',
        tag: `day-closing-${record.id}-${new Date(record.closedAt ?? Date.now()).getTime()}`,
      },
    );
  }

  private async sendWhatsAppSummaries(
    actor: Actor,
    record: DayClosingRecord,
    restaurant: RestaurantDayContext,
  ): Promise<void> {
    if (!restaurant.whatsAppSummaryEnabled) return;
    const recipients = await this.repository.whatsAppRecipients(actor.restaurantId);
    if (recipients.length === 0) return;
    const variables = summaryVariables(record, restaurant.name);
    const closedAt = new Date(record.closedAt ?? Date.now());

    for (const recipient of recipients) {
      try {
        const result = await this.whatsApp.sendDayClosingSummary({
          restaurantId: actor.restaurantId,
          userId: recipient.userId,
          toPhone: recipient.phone,
          businessDate: record.businessDate,
          closedAt,
          variables,
        });
        const sent = Boolean(result.metaMessageId);
        await this.waRepository.createMessage({
          restaurant: { connect: { id: actor.restaurantId } },
          sender: 'RESTRO',
          senderReason: sent ? null : result.senderReason,
          toPhone: recipient.phone,
          metaMessageId: result.metaMessageId ?? undefined,
          templateName: result.templateName,
          status: sent ? 'SENT' : 'FAILED',
          sentAt: sent ? new Date() : undefined,
          failedAt: sent ? undefined : new Date(),
          failReason: sent
            ? undefined
            : (result.senderReason ?? 'WhatsApp did not accept the message'),
        });
      } catch (error) {
        // One recipient failing never stops the others.
        this.logger.error('Day-closing WhatsApp summary failed for a recipient', {
          userId: recipient.userId,
          ...errorDiagnostics(error),
        });
      }
    }
  }
}
