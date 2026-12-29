import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  allowedVoidActions,
  type CreateVoidReasonRequest,
  type ItemVoid,
  type MyVoidRestrictionResponse,
  orderSelectionSnapshotSchema,
  type ResolveVoidRequest,
  type ServeTarget,
  type SettleKitchenWasteRequest,
  type UpdateVoidReasonRequest,
  type VoidOrderItemRequest,
  type VoidOrderRequest,
  type VoidOrderResponse,
  type VoidReason,
  type VoidReasonListQuery,
  type WasteOrderItemRequest,
  type WasteVoidRequest,
} from '@rms/api-contract';
import { NotificationEntity, NotificationType, Prisma, type VoidReasonScope } from '@rms/db';
import { Permission } from '@rms/permissions';

import { detectImageType } from '../ai/storage/scan-image.store';
import {
  type BillAmounts,
  billedUnits,
  billingSubtotal,
  billRates,
  calculateBill,
  clampSavedDiscount,
} from '../bills/billing-calc';
import { actorCan } from '../common/auth/actor-permissions';
import type { Actor } from '../common/auth/authenticated-request';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { LossFlagService } from '../loss/loss-flag.service';
import { NotificationsService } from '../notifications/notifications.service';
import { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import { unitsByStage } from '../orders/kot-progress';
import { lineName, sentQuantity, toOrder, voidReasonText } from '../orders/orders.mapper';
import { OrdersRepository } from '../orders/orders.repository';
import { OrdersService } from '../orders/orders.service';
import { ThermalPrintingService } from '../thermal-printing/thermal-printing.service';
import { type UploadedPhoto, WasteService } from '../waste/waste.service';
import { allocateVoid, VoidAllocationError } from './void-allocation';
import { toItemVoid } from './voids.mapper';
import {
  type LockedVoidContext,
  type NewItemVoid,
  type VoidOrderRecord,
  VoidsRepository,
} from './voids.repository';

/** What a committed void hands to the after-commit work (realtime, prompts, flags). */
export type CommittedVoid = {
  voidIds: string[];
  tableId: string;
  closedSessionIds: string[];
  changedSessionIds: string[];
};

const ALLOCATION_MESSAGES: Record<VoidAllocationError['code'], string> = {
  NOTHING_TO_VOID: 'Nothing left to void on this line',
  TOO_MANY: 'That is more than is left on this line',
  KOT_ITEM_NOT_ON_LINE: 'That ticket line is not part of this order line',
  COMBO_NEEDS_LINE: 'Void a combo from its order line, not one component',
  INCONSISTENT: 'This line changed on another screen. Refresh and try again.',
};

@Injectable()
export class VoidsService {
  private readonly logger = new Logger(VoidsService.name);

  constructor(
    private readonly repository: VoidsRepository,
    private readonly orders: OrdersRepository,
    private readonly qrRealtime: QrRealtimePublisher,
    private readonly notifications: NotificationsService,
    private readonly printing: ThermalPrintingService,
    private readonly flags: LossFlagService,
    private readonly waste: WasteService,
    private readonly ordersService: OrdersService,
  ) {}

  // --- Reasons -------------------------------------------------------------------------------

  reasons(actor: Actor, query: VoidReasonListQuery): Promise<VoidReason[]> {
    return this.repository.reasons(actor.restaurantId, query);
  }

  async createReason(actor: Actor, input: CreateVoidReasonRequest): Promise<VoidReason> {
    try {
      return await this.repository.createReason(actor.restaurantId, input);
    } catch (error) {
      throw this.duplicateReason(error);
    }
  }

  async updateReason(
    actor: Actor,
    id: string,
    input: UpdateVoidReasonRequest,
  ): Promise<VoidReason> {
    let reason: VoidReason | null;
    try {
      reason = await this.repository.updateReason(actor.restaurantId, id, input);
    } catch (error) {
      throw this.duplicateReason(error);
    }
    if (!reason) throw new NotFoundException('Void reason not found');
    return reason;
  }

  // --- Void a whole order (Flow A) -----------------------------------------------------------

  async voidOrder(
    actor: Actor,
    orderId: string,
    input: VoidOrderRequest,
  ): Promise<VoidOrderResponse> {
    const committed = await this.repository.withLockedOrder(
      actor.restaurantId,
      orderId,
      async (context) => {
        const order = this.requireVoidable(context.order);
        if (order.kots.some((ticket) => ticket.status !== 'PENDING' && !ticket.voidedAt)) {
          throw new ConflictException(
            'The kitchen or bar has started this order. Void the started items one by one instead.',
          );
        }
        const reason = await this.requireReason(context, input.reasonId, 'ORDER', input.note);
        const now = new Date();
        const rows: NewItemVoid[] = [];
        for (const item of order.items) {
          const sent = sentQuantity(item.kotItems, item.sentQuantity);
          for (const kotItem of item.kotItems) {
            const left = kotItem.quantity - kotItem.voidedQuantity;
            if (left <= 0) continue;
            await context.addKotItemVoided(kotItem.id, left, kotItem.status);
            rows.push({
              orderItemId: item.id,
              kotId: kotItem.kotId,
              kotItemId: kotItem.id,
              quantity: left,
              kotStatusAtVoid: kotItem.status,
              resolutionStatus: 'NOT_REQUIRED',
              chargedToGuest: false,
            });
          }
          const unsent = item.quantity - sent;
          if (unsent > 0) rows.push(this.unsentRow(item.id, unsent));
          await context.updateLine(item.id, {
            voidedQuantity: Math.max(0, sent - item.voidedQuantity),
            cancel: true,
          });
        }
        await context.settleTickets(order.kots.map((ticket) => ticket.id));
        const voidIds = await context.createVoids(
          rows,
          this.shared(actor, order, reason, input.note, now),
        );
        const reasonText = voidReasonText({ reasonName: reason.name, note: input.note ?? null });
        if (order.bills[0]?.status === 'OPEN') {
          await context.updateBill(
            { status: 'CANCELLED', cancellationReason: reasonText },
            { kind: 'CANCELLED', actorId: actor.userId, reason: reasonText, data: {} },
          );
        }
        const linked = order.qrSessions.map((session) => session.id);
        await context.clearUnpaidShares(linked);
        const closedSessionIds = [
          ...new Set([...linked, ...(input.releaseTable ? await context.tableQrSessionIds() : [])]),
        ];
        await context.closeQrSessions(closedSessionIds, now);
        await context.softDeleteOrder({
          voidedByUserId: actor.userId,
          voidReason: reasonText,
          at: now,
        });
        if (input.releaseTable && order.reservation?.status === 'SEATED') {
          await context.cancelReservation(order.reservation.id, reasonText);
        }
        await context.reconcileTable();
        return { voidIds, tableId: order.tableId, closedSessionIds, changedSessionIds: [] };
      },
    );
    await this.afterCommit(actor.restaurantId, committed);
    await this.flags.onVoid(actor.restaurantId, committed.voidIds);
    const response = await this.response(actor, orderId, committed.voidIds);
    this.printing.printVoidSlips(actor.restaurantId, response.voids);
    return response;
  }

  // --- Void units of one line (Flow B) -------------------------------------------------------

  async voidItem(
    actor: Actor,
    orderId: string,
    itemId: string,
    input: VoidOrderItemRequest,
  ): Promise<VoidOrderResponse> {
    const committed = await this.repository.withLockedOrder(
      actor.restaurantId,
      orderId,
      async (context) => {
        const order = this.requireVoidable(context.order);
        const item = order.items.find((line) => line.id === itemId);
        if (!item) throw new NotFoundException('Order item not found or already voided');
        const reason = await this.requireReason(context, input.reasonId, 'ITEM', input.note);

        const selection =
          item.selectionSnapshot == null
            ? null
            : orderSelectionSnapshotSchema.parse(item.selectionSnapshot);
        let allocation;
        try {
          allocation = allocateVoid(
            {
              quantity: item.quantity,
              voidedQuantity: item.voidedQuantity,
              sentQuantity: sentQuantity(item.kotItems, item.sentQuantity),
              components:
                selection?.components.map(({ menuItemId, quantity }) => ({
                  menuItemId,
                  quantity,
                })) ?? [],
            },
            item.kotItems,
            input,
          );
        } catch (error) {
          if (!(error instanceof VoidAllocationError)) throw error;
          const message = ALLOCATION_MESSAGES[error.code];
          throw error.code === 'INCONSISTENT' || error.code === 'NOTHING_TO_VOID'
            ? new ConflictException(message)
            : new BadRequestException(message);
        }
        // Checked under the lock: the kitchen may have started the ticket since the screen loaded.
        if (allocation.touchesStartedTicket && !actorCan(actor, Permission.ORDER_VOID_SENT)) {
          throw new ForbiddenException(
            'The kitchen has already started this item. Ask a manager to void it.',
          );
        }
        if (
          !actorCan(actor, Permission.ORDER_VOID) &&
          !actorCan(actor, Permission.ORDER_VOID_SENT)
        ) {
          throw new ForbiddenException('Missing void permission');
        }
        // A Loss Detective case can tighten one person's voids: started items need someone else.
        if (allocation.touchesStartedTicket) {
          const until = await context.restrictedUntil(actor.userId);
          if (until) {
            throw new ForbiddenException(
              `Until ${until.toISOString().slice(0, 10)}, another manager has to void items the kitchen has started.`,
            );
          }
        }

        // "Guest still pays" (REST-151): only units the kitchen had started can stay on the bill,
        // preset from the reason. Started units already need `order:void-sent`, which is also
        // what lets the user override the preset.
        const charge =
          allocation.startedUnits > 0 && (input.chargeGuest ?? reason.chargeIfPrepared);
        const chargedUnits = charge ? allocation.startedUnits : 0;

        const activeAfter = item.quantity - item.voidedQuantity - allocation.units;
        // A line with units the guest still pays for stays on the bill, so it is never cancelled.
        const keepLine = activeAfter > 0 || item.chargedVoidQuantity + chargedUnits > 0;
        const rows: NewItemVoid[] = [];
        if (allocation.unsentUnits > 0) rows.push(this.unsentRow(item.id, allocation.unsentUnits));
        for (const part of allocation.parts) {
          await context.addKotItemVoided(part.kotItemId, part.quantity, part.status);
          rows.push({
            orderItemId: item.id,
            kotId: part.kotId,
            kotItemId: part.kotItemId,
            quantity: part.quantity,
            kotStatusAtVoid: part.status,
            resolutionStatus: part.status === 'PENDING' ? 'NOT_REQUIRED' : 'PENDING_RESOLUTION',
            chargedToGuest: charge && part.status !== 'PENDING',
          });
        }
        // Unsent units simply come off the line; sent ones are counted as voided.
        const newQuantity =
          allocation.unsentUnits > 0 && keepLine
            ? item.quantity - allocation.unsentUnits
            : item.quantity;
        // Comps can't outlive the units they were on (REST-133).
        const compedAfter = Math.min(
          item.compedQuantity,
          Math.max(0, activeAfter + item.chargedVoidQuantity + chargedUnits),
        );
        await context.updateLine(item.id, {
          ...(newQuantity !== item.quantity && { quantity: newQuantity }),
          voidedQuantity: allocation.sentUnits,
          ...(chargedUnits > 0 && { chargedVoidQuantity: chargedUnits }),
          ...(compedAfter !== item.compedQuantity && { compedQuantity: compedAfter }),
          cancel: !keepLine,
        });
        await context.settleTickets(allocation.parts.map((part) => part.kotId));
        const voidIds = await context.createVoids(
          rows,
          this.shared(actor, order, reason, input.note, new Date()),
        );

        const bill = order.bills[0];
        if (bill?.status === 'OPEN') {
          const lines = order.items.flatMap((line) =>
            line.id !== item.id
              ? [line]
              : !keepLine
                ? []
                : [
                    {
                      ...line,
                      quantity: newQuantity,
                      voidedQuantity: line.voidedQuantity + allocation.sentUnits,
                      chargedVoidQuantity: line.chargedVoidQuantity + chargedUnits,
                      compedQuantity: compedAfter,
                    },
                  ],
          );
          const totals = this.retotal(lines, bill, await context.maxDiscountPercent());
          await context.updateBill(totals, {
            kind: 'ITEM_VOIDED',
            actorId: actor.userId,
            reason: reason.name,
            data: {
              totalAmount: totals.totalAmount.toFixed(2),
              discountAmount: totals.discountAmount.toFixed(2),
              charged: charge,
            },
          });
        }
        const changedSessionIds = order.qrSessions.map((session) => session.id);
        await context.clearUnpaidShares(
          order.qrSessions.filter((session) => session.shares.length).map((session) => session.id),
        );
        return { voidIds, tableId: order.tableId, closedSessionIds: [], changedSessionIds };
      },
    );
    await this.afterCommit(actor.restaurantId, committed);
    await this.flags.onVoid(actor.restaurantId, committed.voidIds);
    const response = await this.response(actor, orderId, committed.voidIds);
    this.printing.printVoidSlips(actor.restaurantId, response.voids);
    await this.promptStations(
      actor.restaurantId,
      response.voids.filter((entry) => entry.resolutionStatus === 'PENDING_RESOLUTION'),
    );
    return response;
  }

  // --- Send a started dish to waste (REST-151) ----------------------------------------------

  /**
   * Voids started units and logs them as waste. ORDER (order screen): photo required, the units come
   * off the bill, and no manager is needed: the photo is the proof. STATION (kitchen / bar display):
   * one ticket line, the photo may follow, and the units stay billed until the captain picks Remake
   * or Take off bill. The void is committed first; each waste entry is then logged against it, and
   * one that fails stays in the station's "voided, what happened?" list instead of being lost.
   */
  async wasteItem(
    actor: Actor,
    orderId: string,
    itemId: string,
    input: WasteOrderItemRequest,
    photo: UploadedPhoto | undefined,
  ): Promise<VoidOrderResponse> {
    const station = input.source === 'STATION';
    // From a display the guest pays until the captain decides; from the order screen, on request.
    const charge = station || input.chargeGuest === true;
    if (station && !actorCan(actor, Permission.KOT_UPDATE_STATUS)) {
      throw new ForbiddenException('Only the kitchen or bar display can send a ticket to waste');
    }
    if (!station && !actorCan(actor, Permission.ORDER_READ)) {
      throw new ForbiddenException('Missing order permission');
    }
    const hasPhoto = Boolean(photo && photo.size > 0);
    if (!station && !hasPhoto) throw new BadRequestException('Take a photo of the waste');
    if (hasPhoto && photo && !detectImageType(photo.buffer)) {
      throw new BadRequestException('The photo must be a JPEG, PNG or WebP image');
    }

    const committed = await this.repository.withLockedOrder(
      actor.restaurantId,
      orderId,
      async (context) => {
        const order = this.requireVoidable(context.order);
        const item = order.items.find((line) => line.id === itemId);
        if (!item) throw new NotFoundException('Order item not found or already voided');
        if (item.selectionSnapshot != null) {
          const selection = orderSelectionSnapshotSchema.parse(item.selectionSnapshot);
          if (selection.components.length) {
            throw new BadRequestException("A combo can't be sent to waste. Void it instead.");
          }
        }
        const reason = await context.wasteReason(input.wasteReasonId);
        if (!reason) throw new BadRequestException('Pick a waste reason');

        const parts = this.startedParts(item.kotItems, input.quantity, input.kotItemId, station);
        const restricted = await context.restrictedUntil(actor.userId);
        if (restricted && !station) {
          throw new ForbiddenException(
            `Until ${restricted.toISOString().slice(0, 10)}, another manager has to take started items off the bill.`,
          );
        }

        const rows: NewItemVoid[] = [];
        for (const part of parts) {
          await context.addKotItemVoided(part.kotItemId, part.quantity, part.status);
          rows.push({
            orderItemId: item.id,
            kotId: part.kotId,
            kotItemId: part.kotItemId,
            quantity: part.quantity,
            kotStatusAtVoid: part.status,
            // Pending until the waste entry below claims it.
            resolutionStatus: 'PENDING_RESOLUTION',
            chargedToGuest: charge,
            ...(station && { stationWaste: 'AWAITING_CAPTAIN' as const }),
          });
        }
        await context.settleTickets(parts.map((part) => part.kotId));
        const activeAfter = item.quantity - item.voidedQuantity - input.quantity;
        const chargedAfter = item.chargedVoidQuantity + (charge ? input.quantity : 0);
        const wasteCompedAfter = Math.min(
          item.compedQuantity,
          Math.max(0, activeAfter + chargedAfter),
        );
        await context.updateLine(item.id, {
          voidedQuantity: input.quantity,
          ...(charge && { chargedVoidQuantity: input.quantity }),
          ...(wasteCompedAfter !== item.compedQuantity && { compedQuantity: wasteCompedAfter }),
          cancel: activeAfter <= 0 && chargedAfter <= 0,
        });
        const reasonName = `Waste · ${reason.name}`;
        const voidIds = await context.createVoids(rows, {
          reasonId: null,
          reasonName,
          note: input.note || null,
          voidedByUserId: actor.userId,
          orderCaptainUserId: order.table.captainUserId,
          voidedAt: new Date(),
        });

        // A charged dish stays on the bill at full price; nothing to retotal.
        let changedSessionIds: string[] = [];
        if (!charge) {
          await this.rebill(context, actor, order, item.id, { voided: input.quantity }, reasonName);
          changedSessionIds = order.qrSessions.map((session) => session.id);
          await context.clearUnpaidShares(
            order.qrSessions
              .filter((session) => session.shares.length)
              .map((session) => session.id),
          );
        }
        return {
          committed: { voidIds, tableId: order.tableId, closedSessionIds: [], changedSessionIds },
          parts: parts.map((part, index) => ({ ...part, voidId: voidIds[index] ?? '' })),
          menuItemId: item.menuItemId,
          itemName: item.nameSnapshot ?? lineName(item.menuItem.name, item.variantName),
          tableNumber: order.table.tableNumber,
          captainUserId: order.table.captainUserId,
        };
      },
    );
    await this.afterCommit(actor.restaurantId, committed.committed);

    for (const part of committed.parts) {
      try {
        await this.waste.create(
          actor,
          {
            item: {
              subject: 'DISH',
              menuItemId: committed.menuItemId,
              quantity: String(part.quantity),
            },
            reasonId: input.wasteReasonId,
            kotItemVoidId: part.voidId,
            ...(input.note && { note: input.note }),
          },
          photo,
          { photoLater: station, fromServiceWaste: true },
        );
      } catch (error) {
        // The void stands; the station resolves it from its pending list instead.
        this.logger.warn('Waste entry for a wasted dish failed', errorDiagnostics(error));
      }
    }

    if (station && committed.captainUserId && committed.captainUserId !== actor.userId) {
      try {
        await this.notifications.deliver(
          actor.restaurantId,
          [committed.captainUserId],
          {
            type: NotificationType.KOT_ITEM_WASTED,
            title: `${input.quantity} × ${committed.itemName} wasted by the kitchen`,
            body: `Table ${committed.tableNumber}: remake it, or take it off the bill.`,
            entity: NotificationEntity.TABLE,
            entityId: committed.committed.tableId,
            tableId: committed.committed.tableId,
          },
          {
            url: `/orders/tables/${committed.committed.tableId}`,
            tag: `kitchen-waste-${committed.parts[0]?.voidId ?? orderId}`,
          },
        );
      } catch (error) {
        this.logger.warn('Kitchen waste notice failed', errorDiagnostics(error));
      }
    }
    return this.response(actor, orderId, committed.committed.voidIds);
  }

  /**
   * The captain's answer to a dish the kitchen wasted: REMAKE sends the units to the kitchen again
   * (the bill doesn't change), TAKE_OFF_BILL drops them from the bill.
   */
  async settleKitchenWaste(
    actor: Actor,
    orderId: string,
    voidId: string,
    input: SettleKitchenWasteRequest,
  ): Promise<VoidOrderResponse> {
    const remake = input.decision === 'REMAKE';
    const committed = await this.repository.withLockedOrder(
      actor.restaurantId,
      orderId,
      async (context) => {
        const order = this.requireVoidable(context.order);
        const wasted = await context.awaitingStationWaste(voidId);
        if (!wasted) throw new ConflictException('This was already handled. Refresh the order.');
        const item = order.items.find((line) => line.id === wasted.orderItemId);
        if (!item) throw new ConflictException('This line is no longer on the order');
        if (!(await context.settleStationWaste(voidId, remake ? 'REMADE' : 'TAKEN_OFF_BILL'))) {
          throw new ConflictException('This was already handled. Refresh the order.');
        }
        if (remake) {
          // One more unit to send; the wasted one stops being billed, so the bill stays the same.
          await context.updateLine(item.id, {
            quantity: item.quantity + wasted.quantity,
            chargedVoidQuantity: -wasted.quantity,
            cancel: false,
          });
          return {
            voidIds: [voidId],
            tableId: order.tableId,
            closedSessionIds: [],
            changedSessionIds: [],
          };
        }
        const activeAfter = item.quantity - item.voidedQuantity;
        const chargedLeft = item.chargedVoidQuantity - wasted.quantity;
        const takenOffCompedAfter = Math.min(
          item.compedQuantity,
          Math.max(0, activeAfter + chargedLeft),
        );
        await context.updateLine(item.id, {
          chargedVoidQuantity: -wasted.quantity,
          ...(takenOffCompedAfter !== item.compedQuantity && {
            compedQuantity: takenOffCompedAfter,
          }),
          cancel: activeAfter <= 0 && chargedLeft <= 0,
        });
        await this.rebill(
          context,
          actor,
          order,
          item.id,
          { uncharged: wasted.quantity },
          'Wasted by the kitchen · taken off the bill',
        );
        await context.clearUnpaidShares(
          order.qrSessions.filter((session) => session.shares.length).map((session) => session.id),
        );
        return {
          voidIds: [voidId],
          tableId: order.tableId,
          closedSessionIds: [],
          changedSessionIds: order.qrSessions.map((session) => session.id),
        };
      },
    );
    await this.afterCommit(actor.restaurantId, committed);
    if (remake) {
      const item = (await this.repository.findVoids(actor.restaurantId, [voidId]))[0];
      if (item) await this.ordersService.fire(actor, orderId, { itemIds: [item.orderItemId] });
    }
    return this.response(actor, orderId, committed.voidIds);
  }

  /**
   * Started ticket lines to waste, latest stage first (a dropped plate is usually ready); one named
   * line when `kotItemId` is given (the display). A display can only waste what is still at the
   * station, never units already sent to the table (REST-182).
   */
  private startedParts(
    kotItems: VoidOrderRecord['items'][number]['kotItems'],
    quantity: number,
    kotItemId: string | undefined,
    station: boolean,
  ): {
    kotItemId: string;
    kotId: string;
    status: VoidOrderRecord['items'][number]['kotItems'][number]['status'];
    quantity: number;
  }[] {
    const rank = { COMPLETED: 0, READY: 1, PREPARING: 2, PENDING: 3 } as const;
    const started = kotItems
      .filter((kotItem) => !kotItemId || kotItem.id === kotItemId)
      .flatMap((kotItem) => unitsByStage(kotItem).map((stage) => ({ kotItem, ...stage })))
      .filter(({ status }) => status !== 'PENDING' && !(station && status === 'COMPLETED'))
      .sort(
        (a, b) =>
          rank[a.status] - rank[b.status] ||
          a.kotItem.createdAt.getTime() - b.kotItem.createdAt.getTime() ||
          a.kotItem.id.localeCompare(b.kotItem.id),
      );
    if (kotItemId && !started.length) {
      const named = kotItems.find((kotItem) => kotItem.id === kotItemId);
      throw named && named.status === 'PENDING'
        ? new ConflictException('Start this ticket before sending it to waste')
        : new ConflictException('Nothing left on this ticket line to waste');
    }
    const available = started.reduce((sum, units) => sum + units.quantity, 0);
    if (available === 0) {
      throw new ConflictException(
        'The kitchen has not started this item yet. Void it instead of sending it to waste.',
      );
    }
    if (quantity > available) {
      throw new BadRequestException(
        station
          ? `Only ${available} of this item ${available === 1 ? 'is' : 'are'} still at the station.`
          : `Only ${available} of this item ${available === 1 ? 'has' : 'have'} been started. Void the rest instead.`,
      );
    }
    const parts = [];
    let need = quantity;
    for (const { kotItem, status, quantity: units } of started) {
      if (need === 0) break;
      const take = Math.min(need, units);
      parts.push({
        kotItemId: kotItem.id,
        kotId: kotItem.kotId,
        status,
        quantity: take,
      });
      need -= take;
    }
    return parts;
  }

  /** Retotals an open bill after one line's billed units change. */
  private async rebill(
    context: LockedVoidContext,
    actor: Actor,
    order: VoidOrderRecord,
    itemId: string,
    change: { voided?: number; uncharged?: number },
    reason: string,
  ): Promise<void> {
    const bill = order.bills[0];
    if (bill?.status !== 'OPEN') return;
    const lines = order.items.map((line) => {
      if (line.id !== itemId) return line;
      const changed = {
        ...line,
        voidedQuantity: line.voidedQuantity + (change.voided ?? 0),
        chargedVoidQuantity: line.chargedVoidQuantity - (change.uncharged ?? 0),
      };
      // Mirrors the clamp the caller persisted with the line change (REST-133).
      return {
        ...changed,
        compedQuantity: Math.min(changed.compedQuantity, Math.max(0, billedUnits(changed))),
      };
    });
    const totals = this.retotal(lines, bill, await context.maxDiscountPercent());
    await context.updateBill(totals, {
      kind: 'ITEM_VOIDED',
      actorId: actor.userId,
      reason,
      data: {
        totalAmount: totals.totalAmount.toFixed(2),
        discountAmount: totals.discountAmount.toFixed(2),
      },
    });
  }

  // --- Resolve a void after cooking (Flow C) -------------------------------------------------

  /** The signed-in user's active void restriction, so the void dialog can warn before they try. */
  async myRestriction(actor: Actor): Promise<MyVoidRestrictionResponse> {
    const until = await this.repository.restrictedUntil(actor.restaurantId, actor.userId);
    return { restriction: until ? { until: until.toISOString() } : null };
  }

  /** Other tables' ticket lines this voided dish can be served to (REST-151). */
  async serveTargets(actor: Actor, voidId: string): Promise<ServeTarget[]> {
    return this.repository.serveTargets(actor.restaurantId, voidId);
  }

  async pending(actor: Actor, destination?: 'KITCHEN' | 'BAR'): Promise<ItemVoid[]> {
    return (await this.repository.pendingVoids(actor.restaurantId, destination)).map(toItemVoid);
  }

  async detail(actor: Actor, voidId: string): Promise<ItemVoid> {
    const record = await this.repository.findVoid(actor.restaurantId, voidId);
    if (!record) throw new NotFoundException('Void not found');
    const stock =
      record.kotItemId && record.kotItem
        ? await this.repository.stockShare(
            actor.restaurantId,
            record.kotItemId,
            record.quantity,
            record.kotItem.quantity,
          )
        : [];
    return { ...toItemVoid(record), stock };
  }

  /**
   * "Served to another table", "Put stock back" or "Given to guest". The first teammate wins. What
   * is allowed depends on the station and how far the dish got (REST-151): a cooked kitchen dish
   * can't go back into stock, and only a void the guest paid for can be given to the guest.
   */
  async resolve(actor: Actor, voidId: string, input: ResolveVoidRequest): Promise<ItemVoid> {
    await this.repository.withResolution(actor.restaurantId, voidId, async (context) => {
      const record = context.record;
      if (!record) throw new NotFoundException('Void not found');
      if (record.resolutionStatus !== 'PENDING_RESOLUTION') throw this.alreadyResolved();
      const allowed = allowedVoidActions({
        destination: record.kotItem?.kot.destination ?? null,
        kotStatusAtVoid: record.kotStatusAtVoid,
        chargedToGuest: record.chargedToGuest,
      });
      if (!allowed.includes(input.action)) {
        throw new ConflictException(
          input.action === 'RETURN_TO_STOCK'
            ? 'This dish was already cooked, so it can’t go back into stock. Log it as waste or say where it went.'
            : input.action === 'GIVEN_TO_GUEST'
              ? 'Only a void the guest still paid for can be given to the guest.'
              : 'That outcome doesn’t fit this void.',
        );
      }
      if (input.action === 'RETURN_TO_STOCK') {
        const kotNumber = record.kotItem?.kot.kotNumber ?? '';
        await context.returnToStock(
          await context.shares(),
          actor.userId,
          `Void put back · ${kotNumber}`.trim(),
        );
      }
      // REST-151: served to a table that ordered the same dish. That table's ticket deducts it, so
      // this dish's stock goes back: one dish, one deduction.
      if (input.servedToKotItemId) {
        const target = await context.serveTarget(input.servedToKotItemId);
        if (!target || target.free < record.quantity) {
          throw new ConflictException(
            "That ticket line can't take this dish: it's another dish, already served, or already covered.",
          );
        }
        await context.returnToStock(
          await context.shares(),
          actor.userId,
          `Served to ${target.tableNumber} · ${target.kotNumber}`,
        );
      }
      // Given to guest: the sale stands and its stock stays deducted.
      const won = await context.resolve({
        status:
          input.action === 'RETURN_TO_STOCK'
            ? 'RETURNED_TO_STOCK'
            : input.action === 'GIVEN_TO_GUEST'
              ? 'GIVEN_TO_GUEST'
              : 'SERVED_ELSEWHERE',
        resolvedByUserId: actor.userId,
        resolutionNote: input.note || null,
        ...(input.servedToKotItemId && { servedToKotItemId: input.servedToKotItemId }),
      });
      if (!won) throw this.alreadyResolved();
    });
    return this.detail(actor, voidId);
  }

  /**
   * Logs a dish already voided after cooking as waste (REST-151): the void dialog's "Waste it"
   * (photo required) or a kitchen / bar display's prompt (the photo may follow). The waste entry
   * claims the void, so it leaves the pending list.
   */
  async wasteVoid(
    actor: Actor,
    voidId: string,
    input: WasteVoidRequest,
    photo: UploadedPhoto | undefined,
  ): Promise<ItemVoid> {
    const station = input.source === 'STATION';
    if (station && !actorCan(actor, Permission.KOT_UPDATE_STATUS)) {
      throw new ForbiddenException('Only the kitchen or bar display can skip the photo');
    }
    const hasPhoto = Boolean(photo && photo.size > 0);
    if (!station && !hasPhoto) throw new BadRequestException('Take a photo of the waste');
    const entry = await this.detail(actor, voidId);
    if (entry.resolutionStatus !== 'PENDING_RESOLUTION') throw this.alreadyResolved();
    await this.waste.create(
      actor,
      {
        item: { subject: 'DISH', menuItemId: entry.menuItemId, quantity: String(entry.quantity) },
        reasonId: input.wasteReasonId,
        kotItemVoidId: voidId,
        ...(input.note && { note: input.note }),
      },
      hasPhoto ? photo : undefined,
      { photoLater: station, fromServiceWaste: true },
    );
    return this.detail(actor, voidId);
  }

  // --- Helpers -------------------------------------------------------------------------------

  private requireVoidable(order: VoidOrderRecord | null): VoidOrderRecord {
    if (!order) throw new NotFoundException('Order not found');
    if (order.deletedAt || !['OPEN', 'SUBMITTED'].includes(order.status)) {
      throw new ConflictException('This order can no longer be changed');
    }
    const bill = order.bills[0];
    if (bill?.status === 'PAID') {
      throw new ConflictException('This bill is already paid');
    }
    if (bill?.status === 'SPLIT') {
      throw new ConflictException('This bill is split. Unsplit it before voiding items.');
    }
    if (bill?.payments.length) {
      throw new ConflictException('A guest has already paid part of this bill');
    }
    if (
      order.qrSessions.some((session) => session.shares.some((share) => share.status === 'PAID'))
    ) {
      throw new ConflictException('A guest has already paid part of this bill');
    }
    return order;
  }

  private async requireReason(
    context: LockedVoidContext,
    reasonId: string,
    scope: VoidReasonScope,
    note: string | undefined,
  ): Promise<{ id: string; name: string; chargeIfPrepared: boolean }> {
    const reason = await context.reason(reasonId, scope);
    if (!reason) throw new BadRequestException('Pick a reason from the list');
    if (reason.requiresNote && !note) throw new BadRequestException('Add a few words for "Other"');
    return reason;
  }

  private unsentRow(orderItemId: string, quantity: number): NewItemVoid {
    return {
      orderItemId,
      kotId: null,
      kotItemId: null,
      quantity,
      kotStatusAtVoid: null,
      resolutionStatus: 'NOT_REQUIRED',
      chargedToGuest: false,
    };
  }

  private shared(
    actor: Actor,
    order: VoidOrderRecord,
    reason: { id: string; name: string },
    note: string | undefined,
    voidedAt: Date,
  ) {
    return {
      reasonId: reason.id,
      reasonName: reason.name,
      note: note || null,
      voidedByUserId: actor.userId,
      orderCaptainUserId: order.table.captainUserId,
      voidedAt,
    };
  }

  /**
   * New totals after a void. A saved discount that is now above the staff cap (or the subtotal)
   * is lowered rather than blocking the void; an approved one only to the subtotal (REST-133).
   */
  private retotal(
    lines: readonly VoidOrderRecord['items'][number][],
    bill: VoidOrderRecord['bills'][number],
    maxDiscountPercent: Prisma.Decimal,
  ): BillAmounts {
    const discountAmount = clampSavedDiscount(
      bill.discountAmount,
      billingSubtotal(lines),
      maxDiscountPercent,
      bill.discountApprovedById !== null,
    );
    return calculateBill({ lines, rates: billRates(bill), discountAmount });
  }

  private async afterCommit(restaurantId: string, committed: CommittedVoid): Promise<void> {
    if (committed.closedSessionIds.length) {
      await this.qrRealtime.publish(restaurantId, committed.closedSessionIds, {
        kind: 'session.closed',
        tableId: committed.tableId,
      });
    }
    if (committed.changedSessionIds.length) {
      await this.qrRealtime.publish(restaurantId, committed.changedSessionIds, {
        kind: 'bill.changed',
        tableId: committed.tableId,
      });
    }
  }

  /**
   * Phone-only prompt for voids the kitchen had started: clocked-in station staff who can log waste,
   * plus whoever started the ticket; if nobody fits, every station user who can log waste. Best
   * effort after commit.
   */
  private async promptStations(restaurantId: string, voids: readonly ItemVoid[]): Promise<void> {
    if (!voids.length) return;
    try {
      const [loggers, station] = await Promise.all([
        this.notifications.usersWith(restaurantId, Permission.WASTE_LOG),
        this.notifications.usersWith(restaurantId, Permission.KOT_UPDATE_STATUS),
      ]);
      const stationLoggers = loggers.filter((id) => station.includes(id));
      for (const entry of voids) {
        const { clockedIn, starters } = await this.repository.promptCandidates(
          restaurantId,
          entry.kotId ? [entry.kotId] : [],
        );
        let recipients = [
          ...stationLoggers.filter((id) => clockedIn.includes(id)),
          ...starters.filter((id) => loggers.includes(id)),
        ];
        if (!recipients.length) recipients = stationLoggers;
        const title = `${entry.quantity} × ${entry.itemName} was voided`;
        await this.notifications.deliver(
          restaurantId,
          recipients,
          {
            type: NotificationType.KOT_ITEM_VOIDED,
            title,
            body: `Table ${entry.tableNumber} · ${entry.kotNumber ?? ''} · ${entry.reason}. It was already being prepared: what happened to it?`,
            entity: NotificationEntity.KOT_ITEM_VOID,
            entityId: entry.id,
          },
          { url: `/waste/voids/${entry.id}`, tag: `void-${entry.id}` },
        );
      }
    } catch (error) {
      this.logger.warn('Void resolution prompt failed after commit', errorDiagnostics(error));
    }
  }

  private alreadyResolved(): ConflictException {
    return new ConflictException('A teammate already resolved this void');
  }

  private async response(
    actor: Actor,
    orderId: string,
    voidIds: string[],
  ): Promise<VoidOrderResponse> {
    const [order, voids] = await Promise.all([
      this.orders.findById(actor.restaurantId, orderId),
      this.repository.findVoids(actor.restaurantId, voidIds),
    ]);
    if (!order) throw new NotFoundException('Order not found');
    return { order: toOrder(order), voids: voids.map(toItemVoid) };
  }

  private duplicateReason(error: unknown): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return new ConflictException('A reason with this name already exists');
    }
    return error;
  }
}

export type { ItemVoid };
