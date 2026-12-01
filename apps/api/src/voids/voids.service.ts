import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type CreateVoidReasonRequest,
  type ItemVoid,
  orderSelectionSnapshotSchema,
  type UpdateVoidReasonRequest,
  type VoidOrderItemRequest,
  type VoidOrderRequest,
  type VoidOrderResponse,
  type VoidReason,
  type VoidReasonListQuery,
} from '@rms/api-contract';
import { Prisma, type VoidReasonScope } from '@rms/db';
import { Permission } from '@rms/permissions';

import { billingSubtotal, calculateBill } from '../bills/billing-calc';
import { actorCan } from '../common/auth/actor-permissions';
import type { Actor } from '../common/auth/authenticated-request';
import { QrRealtimePublisher } from '../notifications/qr-realtime.publisher';
import { sentQuantity, toOrder, voidReasonText } from '../orders/orders.mapper';
import { OrdersRepository } from '../orders/orders.repository';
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
  constructor(
    private readonly repository: VoidsRepository,
    private readonly orders: OrdersRepository,
    private readonly qrRealtime: QrRealtimePublisher,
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
            await context.addKotItemVoided(kotItem.id, left);
            rows.push({
              orderItemId: item.id,
              kotId: kotItem.kotId,
              kotItemId: kotItem.id,
              quantity: left,
              kotStatusAtVoid: kotItem.status,
              resolutionStatus: 'NOT_REQUIRED',
            });
          }
          const unsent = item.quantity - sent;
          if (unsent > 0) rows.push(this.unsentRow(item.id, unsent));
          await context.updateLine(item.id, {
            voidedQuantity: Math.max(0, sent - item.voidedQuantity),
            cancel: true,
          });
        }
        await context.retireEmptyTickets(order.kots.map((ticket) => ticket.id));
        const voidIds = await context.createVoids(
          rows,
          this.shared(actor, order, reason, input.note, now),
        );
        const reasonText = voidReasonText({ reasonName: reason.name, note: input.note ?? null });
        if (order.bill?.status === 'OPEN') {
          await context.updateBill({ status: 'CANCELLED', cancellationReason: reasonText });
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
    return this.response(actor, orderId, committed.voidIds);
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

        const activeAfter = item.quantity - item.voidedQuantity - allocation.units;
        const rows: NewItemVoid[] = [];
        if (allocation.unsentUnits > 0) rows.push(this.unsentRow(item.id, allocation.unsentUnits));
        for (const part of allocation.parts) {
          await context.addKotItemVoided(part.kotItemId, part.quantity);
          rows.push({
            orderItemId: item.id,
            kotId: part.kotId,
            kotItemId: part.kotItemId,
            quantity: part.quantity,
            kotStatusAtVoid: part.status,
            resolutionStatus: part.status === 'PENDING' ? 'NOT_REQUIRED' : 'PENDING_RESOLUTION',
          });
        }
        // Unsent units simply come off the line; sent ones are counted as voided.
        const newQuantity =
          allocation.unsentUnits > 0 && activeAfter > 0
            ? item.quantity - allocation.unsentUnits
            : item.quantity;
        await context.updateLine(item.id, {
          ...(newQuantity !== item.quantity && { quantity: newQuantity }),
          voidedQuantity: allocation.sentUnits,
          cancel: activeAfter === 0,
        });
        await context.retireEmptyTickets(
          allocation.parts.filter((part) => part.status === 'PENDING').map((part) => part.kotId),
        );
        const voidIds = await context.createVoids(
          rows,
          this.shared(actor, order, reason, input.note, new Date()),
        );

        if (order.bill?.status === 'OPEN') {
          const lines = order.items.flatMap((line) =>
            line.id !== item.id
              ? [line]
              : activeAfter === 0
                ? []
                : [
                    {
                      ...line,
                      quantity: newQuantity,
                      voidedQuantity: line.voidedQuantity + allocation.sentUnits,
                    },
                  ],
          );
          await context.updateBill(
            this.retotal(billingSubtotal(lines), order.bill, await context.maxDiscountPercent()),
          );
        }
        const changedSessionIds = order.qrSessions.map((session) => session.id);
        await context.clearUnpaidShares(
          order.qrSessions.filter((session) => session.shares.length).map((session) => session.id),
        );
        return { voidIds, tableId: order.tableId, closedSessionIds: [], changedSessionIds };
      },
    );
    await this.afterCommit(actor.restaurantId, committed);
    return this.response(actor, orderId, committed.voidIds);
  }

  // --- Helpers -------------------------------------------------------------------------------

  private requireVoidable(order: VoidOrderRecord | null): VoidOrderRecord {
    if (!order) throw new NotFoundException('Order not found');
    if (order.deletedAt || !['OPEN', 'SUBMITTED'].includes(order.status)) {
      throw new ConflictException('This order can no longer be changed');
    }
    if (order.bill?.status === 'PAID') {
      throw new ConflictException('This bill is already paid');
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
  ): Promise<{ id: string; name: string }> {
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
   * New totals after a void. A saved discount that is now above the cap (or the subtotal) is
   * lowered to the cap rather than blocking the void.
   */
  private retotal(
    subtotal: Prisma.Decimal,
    bill: NonNullable<VoidOrderRecord['bill']>,
    maxDiscountPercent: Prisma.Decimal,
  ) {
    const cap = Prisma.Decimal.min(
      subtotal,
      subtotal.mul(maxDiscountPercent).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN),
    );
    return calculateBill({
      subtotal,
      gstRate: bill.gstRate,
      savedDiscount: Prisma.Decimal.min(bill.discountAmount, cap),
      maxDiscountPercent,
    });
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
