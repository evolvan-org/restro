import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type {
  LossFlag,
  LossFlagListQuery,
  LossFlagListResponse,
  LossRecordRef,
  UpdateLossFlagStatusRequest,
} from '@rms/api-contract';
import { NotificationEntity, NotificationType } from '@rms/db';
import { Permission } from '@rms/permissions';
import { buildPageMeta } from '@rms/shared';

import type { Actor } from '../common/auth/authenticated-request';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { NotificationsService } from '../notifications/notifications.service';
import { kotLabel, shiftOf } from './engine/detection';
import { LossFlagsRepository, type NewLossFlag } from './loss-flags.repository';

/**
 * Live Loss Detective flags (REST-94 plan §6). Every trigger runs after commit on a best-effort
 * basis: errors are logged and never fail the triggering void or bill action.
 */
@Injectable()
export class LossFlagService {
  private readonly logger = new Logger(LossFlagService.name);

  constructor(
    private readonly repository: LossFlagsRepository,
    private readonly notifications: NotificationsService,
  ) {}

  async list(actor: Actor, query: LossFlagListQuery): Promise<LossFlagListResponse> {
    const { data, total, newCount } = await this.repository.list(actor.restaurantId, query);
    return {
      data,
      meta: buildPageMeta(query.page, query.pageSize, total),
      newCount,
    };
  }

  async updateStatus(
    actor: Actor,
    id: string,
    input: UpdateLossFlagStatusRequest,
  ): Promise<LossFlag> {
    const updated = await this.repository.updateStatus(
      actor.restaurantId,
      id,
      input.status,
      actor.userId,
    );
    if (!updated) throw new NotFoundException('Flag not found');
    return updated;
  }

  async linkCaseEvidence(
    restaurantId: string,
    caseId: string,
    refs: readonly LossRecordRef[],
  ): Promise<void> {
    await this.bestEffort('linkCaseEvidence', async () => {
      await this.repository.linkToCase(restaurantId, caseId, refs);
    });
  }

  async onVoid(restaurantId: string, voidIds: readonly string[]): Promise<void> {
    if (!voidIds.length) return;
    await this.bestEffort('onVoid', async () => {
      const voids = await this.repository.cookedVoidsByIds(restaurantId, voidIds);
      if (!voids.length) return;
      const config = await this.repository.restaurantFlagConfig(restaurantId);
      if (!config) return;

      const nearby = await this.repository.cookedVoidsAround(restaurantId, voids[0]!.voidedAt);
      const checkedShiftPeople = new Set<string>();

      for (const entry of voids) {
        const shift = shiftOf(entry.voidedAt, config.timezone, config.servicePeriods);
        const localDay = new Date(`${shift.day}T00:00:00.000Z`);
        const dishName =
          entry.kotItem?.componentMenuItem?.name ??
          entry.orderItem.nameSnapshot ??
          entry.orderItem.menuItem.name;
        const kotText = entry.kot ? kotLabel(entry.kot.kotNumber) : 'KOT';
        const records: LossRecordRef[] = [
          { type: 'void', id: entry.id, label: `Void · ${kotText}` },
          ...(entry.kotId ? [{ type: 'kot' as const, id: entry.kotId, label: kotText }] : []),
        ];
        const subjectUserIds = [
          ...new Set([
            entry.voidedByUserId,
            ...(entry.orderCaptainUserId ? [entry.orderCaptainUserId] : []),
          ]),
        ];

        await this.raiseAndNotify({
          restaurantId,
          kind: 'VOID_AFTER_COOKING',
          title: `Void after cooking · ${dishName}`,
          summary: `${entry.quantity} × ${dishName} voided at ${entry.kotStatusAtVoid} (${entry.reasonName}) by ${entry.voidedBy.name}${entry.orderCaptain ? `, captain ${entry.orderCaptain.name}` : ''}.`,
          subjectUserIds,
          occurredAt: entry.voidedAt,
          localDay,
          servicePeriodName: shift.period,
          records,
          dedupeKey: `void:${entry.id}`,
        });

        const people = [
          entry.voidedBy,
          ...(entry.orderCaptain && entry.orderCaptain.id !== entry.voidedBy.id
            ? [entry.orderCaptain]
            : []),
        ];
        const inSameShift = nearby.filter((row) => {
          const rowShift = shiftOf(row.voidedAt, config.timezone, config.servicePeriods);
          return rowShift.day === shift.day && rowShift.period === shift.period;
        });

        for (const person of people) {
          const scopeKey = `${person.id}:${shift.day}:${shift.period}`;
          if (checkedShiftPeople.has(scopeKey)) continue;
          checkedShiftPeople.add(scopeKey);

          const matched = inSameShift.filter(
            (row) => row.voidedByUserId === person.id || row.orderCaptainUserId === person.id,
          );
          if (matched.length < config.flagRepeatedVoids) continue;

          const shiftRecords: LossRecordRef[] = matched.slice(0, 10).map((row) => ({
            type: 'void',
            id: row.id,
            label: `Void · ${row.kot ? kotLabel(row.kot.kotNumber) : 'KOT'}`,
          }));
          await this.raiseAndNotify({
            restaurantId,
            kind: 'REPEATED_VOIDS',
            title: `Repeated voids · ${person.name}`,
            summary: `${person.name} reached ${matched.length} post-cooking voids in ${shift.period} (${shift.day}), hitting the ${config.flagRepeatedVoids}-void limit.`,
            subjectUserIds: [person.id],
            occurredAt: entry.voidedAt,
            localDay,
            servicePeriodName: shift.period,
            records: shiftRecords,
            dedupeKey: `repeated-voids:${scopeKey}`,
          });
        }
      }
    });
  }

  async onBillCancelled(restaurantId: string, billId: string, actorId: string): Promise<void> {
    await this.bestEffort('onBillCancelled', async () => {
      const [bill, config] = await Promise.all([
        this.repository.billForCancelFlag(restaurantId, billId),
        this.repository.restaurantFlagConfig(restaurantId),
      ]);
      if (!bill || !config) return;

      const cookedKots = new Map<string, string>();
      for (const item of bill.order.items) {
        for (const kotItem of item.kotItems) {
          cookedKots.set(kotItem.kotId, kotItem.kot.kotNumber);
        }
      }
      if (!cookedKots.size) return;

      const occurredAt = new Date();
      const shift = shiftOf(occurredAt, config.timezone, config.servicePeriods);
      const records: LossRecordRef[] = [
        { type: 'bill', id: bill.id, label: `Bill ${bill.billNumber}` },
        ...[...cookedKots.entries()].slice(0, 5).map(([kotId, kotNumber]) => ({
          type: 'kot' as const,
          id: kotId,
          label: kotLabel(kotNumber),
        })),
      ];
      await this.raiseAndNotify({
        restaurantId,
        kind: 'BILL_CANCELLED_AFTER_COOKING',
        title: `Cooked bill cancelled · Bill ${bill.billNumber}`,
        summary: `Bill ${bill.billNumber} (₹${bill.totalAmount.toFixed(2)}) was cancelled after food was cooked${bill.cancellationReason ? `: ${bill.cancellationReason}` : ''}.`,
        subjectUserIds: [actorId],
        occurredAt,
        localDay: new Date(`${shift.day}T00:00:00.000Z`),
        servicePeriodName: shift.period,
        records,
        dedupeKey: `bill-cancelled:${bill.id}`,
      });
    });
  }

  async onDiscount(restaurantId: string, billId: string, actorId: string): Promise<void> {
    await this.bestEffort('onDiscount', async () => {
      const [bill, config] = await Promise.all([
        this.repository.billForDiscountFlag(restaurantId, billId),
        this.repository.restaurantFlagConfig(restaurantId),
      ]);
      if (!bill || !config) return;
      if (bill.subtotal.lte(0) || bill.discountAmount.lte(0)) return;

      const pct = bill.discountAmount.div(bill.subtotal).mul(100);
      if (pct.lt(config.flagLargeDiscountPct)) return;

      const occurredAt = new Date();
      const shift = shiftOf(occurredAt, config.timezone, config.servicePeriods);
      await this.raiseAndNotify({
        restaurantId,
        kind: 'LARGE_DISCOUNT',
        title: `Large discount · Bill ${bill.billNumber}`,
        summary: `Discount of ₹${bill.discountAmount.toFixed(2)} (${pct.toDecimalPlaces(1).toFixed()}% of ₹${bill.subtotal.toFixed(2)}) on Bill ${bill.billNumber}.`,
        subjectUserIds: [actorId],
        occurredAt,
        localDay: new Date(`${shift.day}T00:00:00.000Z`),
        servicePeriodName: shift.period,
        records: [{ type: 'bill', id: bill.id, label: `Bill ${bill.billNumber}` }],
        dedupeKey: `large-discount:${bill.id}`,
      });
    });
  }

  private async raiseAndNotify(input: NewLossFlag): Promise<void> {
    const { id, created } = await this.repository.upsertFlag(input);
    if (!created) return;
    const recipients = await this.notifications.usersWith(
      input.restaurantId,
      Permission.LOSS_MANAGE,
    );
    await this.notifications.deliver(
      input.restaurantId,
      recipients,
      {
        type: NotificationType.LOSS_FLAG,
        title: input.title,
        body: input.summary,
        entity: NotificationEntity.LOSS_FLAG,
        entityId: id,
        tableId: null,
      },
      { url: '/inventory/loss?tab=flags', tag: `loss-flag-${id}` },
    );
  }

  private async bestEffort(label: string, action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.logger.warn(`Loss flag ${label} failed after commit`, errorDiagnostics(error));
    }
  }
}
