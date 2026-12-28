'use client';

import { Dialog as SheetPrimitive } from '@base-ui/react/dialog';
import {
  API_ERROR_CODES,
  type CreateOrderRequest,
  currentOrderQuerySchema,
  errorResponseSchema,
  type MenuItem,
  openQrVisitErrorSchema,
} from '@rms/api-contract';
import { Feature } from '@rms/entitlements';
import { Permission } from '@rms/permissions';
import { formatTableLabel } from '@rms/shared';
import {
  ArrowLeft,
  ArrowRightLeft,
  Flame,
  Plus,
  QrCode,
  ShoppingCart,
  Trash2,
  Users,
  Utensils,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import AddOrderItemDialog from '@/components/AddOrderItemDialog';
import OrderingMenu from '@/components/OrderingMenu';
import OrderItemEditors, { type OrderItemEditorsHandle } from '@/components/OrderItemEditors';
import { PageHeader } from '@/components/PageHeader';
import SendOrderDialog from '@/components/SendOrderDialog';
import { ServingGroupPicker } from '@/components/ServingGroups';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Sheet, SheetClose, SheetPortal, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import SendToWasteDialog from '@/components/VoidDialogs/SendToWasteDialog';
import VoidItemDialog from '@/components/VoidDialogs/VoidItemDialog';
import VoidOrderDialog from '@/components/VoidDialogs/VoidOrderDialog';
import useFeatures from '@/hooks/auth/useFeatures';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import useMobileLayout from '@/hooks/useMobileLayout';
import { getApiErrorBody, getApiErrorMessage } from '@/lib/api-error';
import { servingGroupName, usedServingGroups } from '@/lib/serving-groups';
import { tableOrderHref } from '@/lib/table-order';
import { cn } from '@/lib/utils';
import {
  activeUnits,
  lineStages,
  type LineStageTone,
  startedUnits,
  unstartedUnits,
  voidSummary,
} from '@/lib/voids';
import { useGenerateBill, useOrderBill } from '@/services/api/requests/bills';
import {
  useAddOrderItem,
  useArrangeServingGroups,
  useCurrentOrder,
  useFireOrder,
  useOpenOrder,
  useOrderingTable,
  useRemoveOrderItem,
  useStartNextGroup,
  useUpdateOrderItemInstructions,
  useUpdateOrderItemQuantity,
} from '@/services/api/requests/orders';
import { useSettleKitchenWaste } from '@/services/api/requests/voids';
import { useShowChangeTableModal } from '@/store/hooks/modal';

import styles from './order.module.css';

type Props = { tableId: string };

/** Status line colours (REST-151 redesign): text passes 4.5:1 on the order panel. */
const STAGE_TEXT: Record<LineStageTone, string> = {
  unsent: 'text-muted-foreground',
  pending: 'text-slate-600 dark:text-slate-300',
  preparing: 'text-amber-800 dark:text-amber-300',
  ready: 'text-blue-700 dark:text-blue-300',
  served: 'text-green-700 dark:text-green-400',
};
const STAGE_DOT: Record<LineStageTone, string> = {
  unsent: 'bg-neutral-400',
  pending: 'bg-slate-500',
  preparing: 'bg-amber-600',
  ready: 'bg-blue-600',
  served: 'bg-green-600',
};

export default function TableOrder({ tableId }: Props): ReactElement | null {
  const searchParams = useSearchParams();
  const router = useRouter();
  const isMobile = useMobileLayout();
  // The cart stays mounted in the same portal across mobile/desktop layouts, retaining RHF drafts.
  const cartMount = useRef<HTMLDivElement>(null);
  const [cartContainer, setCartContainer] = useState<HTMLDivElement | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const isAllowed = usePermissionGuard([Permission.ORDER_READ]);
  const { can } = usePermissions();
  const { has } = useFeatures();
  const showChangeTable = useShowChangeTableModal();
  // Editor handles expose the existing RHF drafts; no duplicate form/error state.
  const itemEditors = useRef(new Map<string, OrderItemEditorsHandle>());
  const preparingSend = useRef<Promise<void> | null>(null);
  // Aggregate child RHF dirty metadata only; each editor still owns its drafts.
  const [dirtyEditors, setDirtyEditors] = useState<ReadonlySet<string>>(new Set());
  const handleDraftChange = useCallback((id: string, dirty: boolean): void => {
    setDirtyEditors((previous) => {
      if (previous.has(id) === dirty) return previous;
      const next = new Set(previous);
      if (dirty) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const {
    mutateAsync: generateBill,
    data: generatedBill,
    isPending: isGeneratingBill,
  } = useGenerateBill();
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const { mutateAsync: addOrderItem, ...addItem } = useAddOrderItem();
  const { mutateAsync: removeOrderItem, ...removeItem } = useRemoveOrderItem();
  const { mutateAsync: updateOrderItemQuantity, ...updateQuantity } = useUpdateOrderItemQuantity();
  const { mutateAsync: updateOrderItemInstructions, ...updateInstructions } =
    useUpdateOrderItemInstructions();
  const { mutateAsync: sendOrder, ...fireOrder } = useFireOrder();
  const { mutateAsync: arrangeGroups, isPending: isArranging } = useArrangeServingGroups();
  const { mutateAsync: startNextGroup, isPending: isStartingGroup } = useStartNextGroup();
  const [isSendDialogOpen, setIsSendDialogOpen] = useState(false);
  const [voidingItemId, setVoidingItemId] = useState<string | null>(null);
  const [wastingItemId, setWastingItemId] = useState<string | null>(null);
  const settleKitchenWaste = useSettleKitchenWaste();
  const [isVoidOrderOpen, setIsVoidOrderOpen] = useState(false);
  const isMutating =
    addItem.isPending ||
    removeItem.isPending ||
    updateQuantity.isPending ||
    updateInstructions.isPending ||
    fireOrder.isPending ||
    isArranging ||
    isStartingGroup ||
    isGeneratingBill;
  const canUpdate = can(Permission.ORDER_UPDATE);
  const canWrite = can(Permission.ORDER_WRITE);
  const canReadMenu = can(Permission.MENU_READ);
  const isValidId = currentOrderQuerySchema.safeParse({ tableId }).success;
  const current = useCurrentOrder(tableId, isAllowed && isValidId);
  const orderBill = useOrderBill(current.data?.id, isAllowed && can(Permission.BILL_READ));
  useEffect(() => {
    if (generatedBill) router.push(`/billing/${generatedBill.id}`);
  }, [generatedBill, router]);
  useEffect(() => {
    // An explicit null delays the portal until its grid host exists, avoiding a body fallback.
    setCartContainer(cartMount.current);
  }, [current.data?.id]);
  const {
    mutateAsync: openOrder,
    isPending: isOpening,
    error: openError,
    variables: openVariables,
  } = useOpenOrder();
  const table = useOrderingTable(
    tableId,
    isAllowed && isValidId && canWrite && current.data === null,
  );
  const needsCleaning = table.data?.currentStatus.code === 'NEEDS_CLEANING';
  // REST-160: links that mean "start" carry start=1; the screen opens the order once, then drops it.
  const linkReservationId = searchParams.get('reservationId');
  const start = searchParams.get('start') === '1';
  const startHandled = useRef(false);

  // Set when guests at this table are already ordering by QR and no party is linked to them yet.
  const [openVisit, setOpenVisit] = useState<{
    input: CreateOrderRequest | null;
    message: string;
  } | null>(null);
  const openVisitPromptRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (openVisit) openVisitPromptRef.current?.focus();
  }, [openVisit]);

  function showOpenVisit(input: CreateOrderRequest, error: unknown): void {
    const body = getApiErrorBody(error, errorResponseSchema);
    if (body?.code !== API_ERROR_CODES.TABLE_HAS_OPEN_QR_VISIT) {
      setOpenVisit(null);
      return;
    }
    const conflict = getApiErrorBody(error, openQrVisitErrorSchema);
    setOpenVisit({
      input: conflict ? { ...input, attachToOpenOrder: conflict.openVisit } : null,
      message: Array.isArray(body.message) ? body.message.join(' ') : body.message,
    });
  }

  async function startOrder(reservationId: string): Promise<void> {
    const input: CreateOrderRequest = { tableId, reservationId };
    try {
      const opened = await openOrder(input);
      setOpenVisit(null);
      // The API's 409 can return the booking's open order on another table.
      if (opened.tableId !== tableId) router.replace(tableOrderHref(opened.tableId));
    } catch (error) {
      // useOpenOrder reports other API failures; the screen shows the reason with Try again.
      showOpenVisit(input, error);
    }
  }

  useEffect(() => {
    if (!start) {
      startHandled.current = false;
      return;
    }
    if (startHandled.current || !isAllowed || !isValidId) return;
    if (current.isPending || current.isFetching || current.isError) return;
    const noOrder = current.data === null;
    // Without a booking in the link, wait for the table's current booking.
    if (noOrder && canWrite && !linkReservationId && (table.isPending || table.isFetching)) {
      return;
    }
    startHandled.current = true;
    // Drop start=1 even when an order exists, so Back, refresh or a voided order can't restart.
    router.replace(tableOrderHref(tableId, { reservationId: linkReservationId }));
    if (!noOrder || !canWrite) return;
    const reservationId = linkReservationId ?? table.data?.activeReservation?.id;
    if (reservationId) void startOrder(reservationId);
    // startOrder is recreated each render; the guard ref makes this run once per start link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    start,
    isAllowed,
    isValidId,
    current.isPending,
    current.isFetching,
    current.isError,
    current.data,
    canWrite,
    linkReservationId,
    table.isPending,
    table.isFetching,
    table.data,
    tableId,
    router,
  ]);

  async function attachToOpenVisit(): Promise<void> {
    const input = openVisit?.input;
    if (!input) return;
    try {
      await openOrder(input);
      setOpenVisit(null);
    } catch (error) {
      showOpenVisit(input, error);
    }
  }

  async function prepareSend(): Promise<void> {
    if (preparingSend.current) return preparingSend.current;
    const pending = (async (): Promise<void> => {
      // Reuse any blur-triggered save, and stop on validation or API failure.
      for (const editor of [...itemEditors.current.values()]) {
        if (!(await editor.save())) return;
      }
      fireOrder.reset();
      setIsSendDialogOpen(true);
    })();
    preparingSend.current = pending;
    try {
      await pending;
    } finally {
      preparingSend.current = null;
    }
  }

  async function generateCurrentBill(): Promise<void> {
    if (
      !current.data ||
      [...itemEditors.current.values()].some((editor) => editor.hasUnsavedChanges())
    )
      return;
    try {
      await generateBill(current.data.id);
    } catch {
      /* Billing request hook reports the error. Do not save drafts implicitly. */
    }
  }

  if (!isAllowed) return null;

  const order = current.data;
  const canEdit = canUpdate && Boolean(order && ['OPEN', 'SUBMITTED'].includes(order.status));
  const activeItems = order?.items.filter((item) => item.status === 'ACTIVE') ?? [];
  const unsentItems = activeItems
    .filter((item) => item.quantity > item.sentQuantity)
    .map((item) => ({ ...item, quantity: item.quantity - item.sentQuantity }));
  // REST-182: dishes by serving group; an order served in one go keeps the plain list.
  const servingGroups = usedServingGroups(activeItems);
  const nextGroup = order?.nextServingGroup ?? null;
  const sentStages = activeItems.flatMap((item) => item.kitchen ?? []);
  const startedGroup =
    order && sentStages.some(({ status }) => status !== 'COMPLETED') ? order.servingGroup : null;

  function groupState(group: number): string {
    const items = activeItems.filter((item) => item.servingGroup === group);
    const stages = items.flatMap((item) => item.kitchen ?? []);
    if (stages.length === 0) return 'Not sent';
    if (group > (order?.servingGroup ?? 1) && stages.every(({ status }) => status === 'PENDING')) {
      return 'Not started';
    }
    const unsent = items.some((item) => item.quantity > item.sentQuantity);
    return !unsent && stages.every(({ status }) => status === 'COMPLETED')
      ? 'Served'
      : 'In progress';
  }

  async function handleStartGroup(): Promise<void> {
    if (!order || !nextGroup) return;
    try {
      await startNextGroup({ orderId: order.id, expectedGroup: nextGroup.group });
      toast.success(`${servingGroupName(nextGroup.group)} started`);
    } catch {
      // The request hook reports the error and refreshes the order.
    }
  }

  const cancelledItems = order?.items.filter((item) => item.status === 'CANCELLED') ?? [];
  // REST-115: captains void unsent / pending units; started ones need order:void-sent.
  const canVoidSent = can(Permission.ORDER_VOID_SENT);
  const canVoidItems =
    Boolean(order && ['OPEN', 'SUBMITTED'].includes(order.status)) &&
    (can(Permission.ORDER_VOID) || canVoidSent);
  const orderStarted = activeItems.some((item) =>
    (item.kitchen ?? []).some((stage) => stage.status !== 'PENDING'),
  );
  const canChangeTable = can(Permission.RESERVATION_MOVE_TABLE);
  const canVoidOrder =
    can(Permission.ORDER_VOID) &&
    Boolean(order && ['OPEN', 'SUBMITTED'].includes(order.status)) &&
    !orderStarted;
  const voidingItem = activeItems.find((item) => item.id === voidingItemId) ?? null;
  // REST-151: anyone who logs waste can send a started dish to waste, with a photo as the proof.
  const orderOpen = Boolean(order && ['OPEN', 'SUBMITTED'].includes(order.status));
  const canWasteItems = orderOpen && can(Permission.WASTE_LOG) && has(Feature.WASTE);
  const wastingItem = activeItems.find((item) => item.id === wastingItemId) ?? null;
  const error = current.error ?? table.error;
  const tableNumber = order
    ? formatTableLabel(order.table.tableNumber, order.table.mergedTableNumbers)
    : table.data?.tableNumber;
  const orderQrGuests = order?.qrSession?.guests ?? [];
  const orderGuestNames = order?.reservation
    ? order.reservation.guest.guestName
    : orderQrGuests.length <= 2
      ? orderQrGuests.map((guest) => guest.displayName).join(', ')
      : `${orderQrGuests[0]?.displayName}, ${orderQrGuests[1]?.displayName} +${orderQrGuests.length - 2}`;
  const orderGuestPhone =
    order?.reservation?.guest.phoneNumber ?? orderQrGuests[0]?.phoneNumber ?? null;
  const orderGuestCount = order?.reservation?.partySize ?? order?.qrSession?.guestCount ?? null;
  const isQrOrder = Boolean(order?.qrSession);

  return (
    <section className={styles.screen}>
      {/* Only the title and back sit in the app header; this route keeps its fixed-height shell. */}
      <PageHeader
        title={tableNumber ? `Table ${tableNumber}` : 'Table order'}
        back={{ label: 'Back to floor', href: '/dashboard' }}
      />
      <div className={styles.toolbar}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          {order && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge>{order.status}</Badge>
              {order.readyToServe && <Badge>Ready to serve</Badge>}
              <span className="hidden text-muted-foreground lg:inline">
                Opened{' '}
                <time dateTime={order.openedAt}>{new Date(order.openedAt).toLocaleString()}</time>
              </span>
              {isQrOrder && <Badge variant="secondary">QR order</Badge>}
              {orderGuestNames && (
                <span>
                  {orderGuestNames}
                  {orderGuestCount
                    ? ` · ${orderGuestCount} ${orderGuestCount === 1 ? 'guest' : 'guests'}`
                    : ''}
                  {orderGuestPhone ? ` · ${orderGuestPhone}` : ''}
                </span>
              )}
            </div>
          )}
        </div>
        {canChangeTable && order && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={isMutating}
            onClick={() => showChangeTable({ fromTableId: tableId }, { openOrderAfter: true })}
          >
            <ArrowRightLeft className="size-4" aria-hidden />
            Change table
          </Button>
        )}
        {canVoidOrder && order && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn(
              !canChangeTable && 'ml-auto',
              'border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800 dark:border-red-900 dark:text-red-400',
            )}
            disabled={isMutating}
            onClick={() => setIsVoidOrderOpen(true)}
          >
            <Trash2 className="size-4" aria-hidden />
            Void order
          </Button>
        )}
      </div>

      {!isValidId && <p role="alert">Invalid table link.</p>}

      {isValidId && current.isPending && (
        <p className="text-sm text-muted-foreground">Loading table order...</p>
      )}

      {error && (
        <div role="alert" className="space-y-3 rounded-lg border p-4">
          <p className="text-sm text-destructive">
            {getApiErrorMessage(error, 'Unable to load the table order.')}
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void current.refetch();
              if (table.error) void table.refetch();
            }}
          >
            Try again
          </Button>
        </div>
      )}

      {current.data === null && !error && (
        <section className="max-w-lg space-y-4 rounded-lg border p-5" aria-label="Table order">
          {start || isOpening ? (
            <p role="status" className="text-sm text-muted-foreground">
              Opening order…
            </p>
          ) : openVisit ? (
            <div className="space-y-2">
              <div
                ref={openVisitPromptRef}
                role="group"
                tabIndex={-1}
                aria-labelledby="start-order-visit-title"
                aria-describedby="start-order-visit-description"
                className="flex items-start gap-3 rounded-lg bg-muted/60 p-3"
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">
                  <QrCode className="size-4" aria-hidden="true" />
                </div>
                <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                  <p id="start-order-visit-title" className="font-semibold">
                    {openVisit.input ? 'Is this the same party?' : 'QR visit in progress'}
                  </p>
                  <p id="start-order-visit-description" className="text-sm text-muted-foreground">
                    {openVisit.message}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {openVisit.input && (
                  <Button
                    type="button"
                    className="min-h-11 whitespace-normal"
                    disabled={isOpening}
                    onClick={() => void attachToOpenVisit()}
                  >
                    {isOpening ? 'Attaching…' : 'Yes, attach to QR visit'}
                  </Button>
                )}
                <Button
                  type="button"
                  className="min-h-11 whitespace-normal"
                  variant="outline"
                  disabled={isOpening}
                  onClick={() => {
                    setOpenVisit(null);
                    if (openVisit.input) {
                      toast.info('Change this booking’s table, or review the QR order first.');
                    }
                  }}
                >
                  {openVisit.input ? 'No, different party' : 'Back'}
                </Button>
              </div>
            </div>
          ) : openError ? (
            <div role="alert" className="space-y-3">
              <p className="text-sm text-destructive">
                {getApiErrorMessage(openError, 'Unable to open the order.')}
              </p>
              <div className="flex flex-wrap gap-2">
                {openVariables?.reservationId && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void startOrder(openVariables.reservationId)}
                  >
                    Try again
                  </Button>
                )}
                <Link href="/dashboard" className={buttonVariants({ variant: 'outline' })}>
                  Back to floor
                </Link>
              </div>
            </div>
          ) : (
            <>
              <h2 className="text-xl font-semibold">No open order</h2>
              <p className="text-sm text-muted-foreground">
                There is no open order for this table.
              </p>
              {canWrite && table.data && !table.data.isActive && (
                <p role="alert" className="text-sm text-destructive">
                  This table is inactive.
                </p>
              )}
              {canWrite && needsCleaning && (
                <p role="status" className="text-sm text-muted-foreground">
                  Mark the table available on the floor board before starting an order.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {canWrite &&
                  table.data?.isActive &&
                  !needsCleaning &&
                  table.data.activeReservation && (
                    <Button
                      type="button"
                      disabled={current.isFetching}
                      onClick={() => {
                        const reservation = table.data?.activeReservation;
                        if (reservation) void startOrder(reservation.id);
                      }}
                    >
                      Start order for {table.data.activeReservation.guest.guestName}
                    </Button>
                  )}
                <Link href="/dashboard" className={buttonVariants({ variant: 'outline' })}>
                  Back to floor
                </Link>
              </div>
            </>
          )}
        </section>
      )}

      <Sheet
        open={Boolean(order) && (!isMobile || mobileCartOpen)}
        modal={isMobile}
        disablePointerDismissal
        onOpenChange={(open) => {
          if (isMobile) setMobileCartOpen(open);
        }}
      >
        {order && (
          <div className={styles.workspace}>
            <div ref={cartMount} className={styles.cartMount}>
              <SheetPortal container={cartContainer} keepMounted>
                <SheetPrimitive.Popup
                  role={isMobile ? 'dialog' : 'region'}
                  aria-modal={isMobile || undefined}
                  aria-label="Current order"
                  initialFocus={isMobile ? undefined : false}
                  finalFocus={isMobile ? undefined : false}
                  className={styles.cart}
                >
                  <SheetClose className={styles.backToMenu}>
                    <ArrowLeft className="size-4" aria-hidden /> Back to menu
                  </SheetClose>
                  <div className="shrink-0 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="rounded-full border bg-muted px-5 py-1 text-sm font-medium">
                        {isQrOrder && !order.reservation ? 'QR Dine-in' : 'Dine-in'}
                      </span>
                      <SheetTitle className="text-sm text-muted-foreground">
                        Current order
                      </SheetTitle>
                    </div>
                    <div className="space-y-1.5 rounded-xl border bg-muted/40 px-3 py-2 text-sm">
                      <div className="flex items-center gap-2">
                        <Utensils className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        <span>{tableNumber ? `Table ${tableNumber}` : 'Table order'}</span>
                      </div>
                      {orderGuestNames && (
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Users className="size-3.5 shrink-0" aria-hidden />
                          <span className="truncate">
                            {orderGuestNames}
                            {orderGuestCount
                              ? ` · ${orderGuestCount} ${orderGuestCount === 1 ? 'guest' : 'guests'}`
                              : ''}
                            {orderGuestPhone ? ` · ${orderGuestPhone}` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className={styles.cartItems}>
                    {activeItems.length === 0 && (
                      <div className="flex min-h-full flex-col items-center justify-center gap-3 py-3 text-center text-sm text-muted-foreground">
                        <ShoppingCart className="size-8 opacity-50" aria-hidden />
                        <p>Cart is empty</p>
                        <p className="max-w-52 text-xs">
                          {canEdit && canReadMenu
                            ? 'No active items. Add an item from the menu.'
                            : 'No active items in this order.'}
                        </p>
                      </div>
                    )}
                    {nextGroup?.reminder && (
                      <p
                        role="status"
                        className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-sm font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
                      >
                        {servingGroupName(order.servingGroup)} is served. Start{' '}
                        {servingGroupName(nextGroup.group)} when the guests are ready.
                      </p>
                    )}
                    {servingGroups.map((group) => (
                      <section
                        key={group}
                        aria-label={`Serve ${servingGroupName(group)}`}
                        className="mb-4"
                      >
                        {servingGroups.length > 1 && (
                          <div className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2 text-sm">
                            <h3 className="font-semibold">Serve {servingGroupName(group)}</h3>
                            <span className="text-xs font-medium text-muted-foreground">
                              {groupState(group)}
                            </span>
                          </div>
                        )}
                        <ul className="space-y-4">
                          {activeItems
                            .filter((item) => item.servingGroup === group)
                            .map((item) => (
                              <li
                                key={item.id}
                                className="flex flex-col gap-1.5 border-b py-3.5 text-sm first:pt-0 last:border-0"
                              >
                                <div className="flex items-start justify-between gap-3 text-[15px] font-semibold">
                                  <p className="min-w-0 break-words">{item.name}</p>
                                  <span className="shrink-0 tabular-nums">{item.lineTotal}</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
                                  <span className="tabular-nums">
                                    {activeUnits(item) + (item.chargedVoidQuantity ?? 0)} ×{' '}
                                    {item.unitPrice}
                                  </span>
                                  {lineStages(item).map((stage) => (
                                    <span
                                      key={stage.tone}
                                      className={cn(
                                        'inline-flex items-center gap-1.5 font-medium',
                                        STAGE_TEXT[stage.tone],
                                      )}
                                    >
                                      <span
                                        className={cn(
                                          'size-[7px] rounded-full',
                                          STAGE_DOT[stage.tone],
                                        )}
                                        aria-hidden
                                      />
                                      {stage.text}
                                    </span>
                                  ))}
                                </div>
                                {voidSummary(item) && (
                                  <p className="text-[13px] text-red-700 dark:text-red-400">
                                    {voidSummary(item)}
                                  </p>
                                )}
                                {(!canEdit || item.quantity === item.sentQuantity) &&
                                  item.specialInstructions && (
                                    <p className="rounded-md bg-muted px-2 py-1.5 text-[13px] break-words">
                                      Note: {item.specialInstructions}
                                    </p>
                                  )}
                                {item.stockUsageIssues?.map((issue) => (
                                  <p key={issue} className="break-words text-destructive">
                                    Stock usage skipped. {issue}
                                  </p>
                                ))}
                                {item.kitchenWaste?.map((wasted) => (
                                  <div
                                    key={wasted.voidId}
                                    role="status"
                                    className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
                                  >
                                    <p className="text-[13px]">
                                      <span className="font-semibold">
                                        {wasted.quantity} wasted by the kitchen.
                                      </span>{' '}
                                      Still on the bill until you choose.
                                    </p>
                                    {orderOpen && (
                                      <span className="flex gap-2">
                                        <Button
                                          type="button"
                                          size="sm"
                                          disabled={settleKitchenWaste.isPending}
                                          onClick={() =>
                                            settleKitchenWaste.mutate({
                                              orderId: order.id,
                                              voidId: wasted.voidId,
                                              decision: 'REMAKE',
                                            })
                                          }
                                        >
                                          Remake
                                        </Button>
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          disabled={settleKitchenWaste.isPending}
                                          onClick={() =>
                                            settleKitchenWaste.mutate({
                                              orderId: order.id,
                                              voidId: wasted.voidId,
                                              decision: 'TAKE_OFF_BILL',
                                            })
                                          }
                                        >
                                          Take off bill
                                        </Button>
                                      </span>
                                    )}
                                  </div>
                                ))}
                                {/* Only unsent units are edited; lines with voids change only through Void. */}
                                {canEdit &&
                                  item.quantity > item.sentQuantity &&
                                  (item.voidedQuantity ?? 0) === 0 && (
                                    <OrderItemEditors
                                      ref={(editor) => {
                                        if (editor) itemEditors.current.set(item.id, editor);
                                        else itemEditors.current.delete(item.id);
                                      }}
                                      item={item}
                                      onDraftChange={handleDraftChange}
                                      disabled={isMutating || isSendDialogOpen}
                                      onQuantity={async (input) => {
                                        await updateOrderItemQuantity({
                                          orderId: order.id,
                                          itemId: item.id,
                                          input,
                                        });
                                      }}
                                      onInstructions={async (input) => {
                                        await updateOrderItemInstructions({
                                          orderId: order.id,
                                          itemId: item.id,
                                          input,
                                        });
                                      }}
                                    />
                                  )}
                                {/* Dishes not sent yet are arranged while sending the order. */}
                                {canEdit && item.sentQuantity > 0 && unstartedUnits(item) > 0 && (
                                  <div className="flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
                                    <span>Serve</span>
                                    <ServingGroupPicker
                                      name={item.name}
                                      value={item.servingGroup}
                                      disabled={isMutating}
                                      onChange={(servingGroup) => {
                                        // The request hook reports a failed move.
                                        void arrangeGroups({
                                          orderId: order.id,
                                          items: [{ orderItemId: item.id, servingGroup }],
                                        }).catch(() => undefined);
                                      }}
                                    />
                                  </div>
                                )}
                                {(() => {
                                  const showAddMore =
                                    canEdit &&
                                    item.sentQuantity > 0 &&
                                    item.quantity === item.sentQuantity &&
                                    (item.voidedQuantity ?? 0) === 0;
                                  const showWaste =
                                    canWasteItems &&
                                    startedUnits(item) > 0 &&
                                    !item.selections?.components.length;
                                  const showVoid =
                                    canVoidItems && item.sentQuantity > 0 && activeUnits(item) > 0;
                                  const showRemove = canEdit && item.sentQuantity === 0;
                                  if (!showAddMore && !showWaste && !showVoid && !showRemove)
                                    return null;
                                  const voidBlocked = !canVoidSent && unstartedUnits(item) === 0;
                                  return (
                                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                                      {showAddMore && (
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="sm"
                                          className="mr-auto -ml-2"
                                          disabled={isMutating}
                                          aria-label={`Add one more ${item.name}`}
                                          onClick={async () => {
                                            try {
                                              await updateOrderItemQuantity({
                                                orderId: order.id,
                                                itemId: item.id,
                                                input: { quantity: item.quantity + 1 },
                                              });
                                            } catch {
                                              // The request hook reports the error.
                                            }
                                          }}
                                        >
                                          <Plus className="size-4" aria-hidden />
                                          Add more
                                        </Button>
                                      )}
                                      {showRemove && (
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="sm"
                                          className="text-muted-foreground"
                                          disabled={isMutating}
                                          aria-label={`Remove ${item.name} from order`}
                                          onClick={async () => {
                                            try {
                                              await removeOrderItem({
                                                orderId: order.id,
                                                itemId: item.id,
                                              });
                                            } catch {
                                              // The request hook reports the error and leaves the line available.
                                            }
                                          }}
                                        >
                                          {removeItem.isPending &&
                                          removeItem.variables?.itemId === item.id
                                            ? 'Removing...'
                                            : 'Remove'}
                                        </Button>
                                      )}
                                      {showWaste && (
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          disabled={isMutating}
                                          aria-label={`Send ${item.name} to waste`}
                                          onClick={() => setWastingItemId(item.id)}
                                        >
                                          <Flame className="size-4" aria-hidden />
                                          Waste
                                        </Button>
                                      )}
                                      {showVoid && (
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          className="border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800 dark:border-red-900 dark:text-red-400"
                                          disabled={isMutating || voidBlocked}
                                          title={
                                            voidBlocked
                                              ? 'The kitchen has started this. Ask a manager to void it.'
                                              : undefined
                                          }
                                          aria-label={`Void ${item.name}`}
                                          onClick={() => setVoidingItemId(item.id)}
                                        >
                                          <Trash2 className="size-4" aria-hidden />
                                          Void
                                        </Button>
                                      )}
                                    </div>
                                  );
                                })()}
                              </li>
                            ))}
                        </ul>
                      </section>
                    ))}
                    {cancelledItems.length > 0 && (
                      <details className="border-t pt-3 text-sm text-muted-foreground">
                        <summary className="cursor-pointer">
                          Cancelled items ({cancelledItems.length})
                        </summary>
                        <ul className="mt-3 space-y-2">
                          {cancelledItems.map((item) => (
                            <li key={item.id}>
                              <p>
                                {item.name} · {item.quantity} × {item.unitPrice}
                              </p>
                              {item.specialInstructions && (
                                <p className="break-words">{item.specialInstructions}</p>
                              )}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                  <div className={styles.cartFooter}>
                    {can(Permission.BILL_READ) && orderBill.isError && (
                      <p role="alert" className="text-sm text-destructive">
                        {getApiErrorMessage(orderBill.error, 'Unable to load the bill.')}{' '}
                        <Button variant="link" onClick={() => void orderBill.refetch()}>
                          Retry
                        </Button>
                      </p>
                    )}
                    {orderBill.data && (
                      <Link
                        href={`/billing/${orderBill.data.id}`}
                        className="text-center text-sm underline"
                      >
                        View bill {orderBill.data.billNumber}
                      </Link>
                    )}
                    {can(Permission.BILL_GENERATE) &&
                      order.status === 'SUBMITTED' &&
                      orderBill.data === null && (
                        <div className="space-y-1">
                          <Button
                            type="button"
                            variant="outline"
                            className="w-full"
                            disabled={
                              isMutating ||
                              dirtyEditors.size > 0 ||
                              isSendDialogOpen ||
                              orderBill.isFetching ||
                              !order.readyToServe
                            }
                            onClick={() => void generateCurrentBill()}
                          >
                            {isGeneratingBill ? 'Generating…' : 'Generate bill'}
                          </Button>
                          {dirtyEditors.size > 0 && (
                            <p className="text-xs text-muted-foreground">
                              Save order item changes before generating a bill.
                            </p>
                          )}
                          {!order.readyToServe && (
                            <p className="text-xs text-muted-foreground">
                              The bill can be generated once every item has been served.
                            </p>
                          )}
                        </div>
                      )}
                    <div
                      aria-live="polite"
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      <span className="text-muted-foreground">Total</span>
                      <span className="font-semibold tabular-nums">{order.total}</span>
                    </div>
                    {canEdit && nextGroup && (
                      <Button
                        type="button"
                        variant={nextGroup.reminder ? 'default' : 'outline'}
                        className="h-11 w-full rounded-2xl"
                        disabled={isMutating || isSendDialogOpen}
                        onClick={() => void handleStartGroup()}
                      >
                        {isStartingGroup
                          ? 'Starting…'
                          : `Start ${servingGroupName(nextGroup.group)}`}
                      </Button>
                    )}
                    {canEdit && (
                      <Button
                        type="button"
                        className="h-11 w-full rounded-2xl"
                        disabled={isMutating || unsentItems.length === 0}
                        onClick={() => void prepareSend()}
                      >
                        Send to kitchen
                      </Button>
                    )}
                  </div>
                </SheetPrimitive.Popup>
              </SheetPortal>
            </div>
            {canReadMenu && (
              <div className={styles.menuPanel}>
                <OrderingMenu
                  onAdd={
                    canEdit
                      ? async (item) => {
                          setSelectedItem(item);
                        }
                      : undefined
                  }
                  isAdding={isMutating}
                />
              </div>
            )}
          </div>
        )}
        {order && (
          <SheetTrigger className={styles.viewCart}>
            <span className="flex items-center gap-2">
              <ShoppingCart className="size-5" aria-hidden />
              <span>
                View cart · {activeItems.reduce((total, item) => total + activeUnits(item), 0)}{' '}
                items
              </span>
            </span>
            <span className="shrink-0 tabular-nums">{order.total}</span>
          </SheetTrigger>
        )}
        {selectedItem && order && canEdit && (
          <AddOrderItemDialog
            key={`${order.id}:${selectedItem.id}`}
            item={selectedItem}
            isPending={isMutating}
            onClose={() => setSelectedItem(null)}
            onAdd={async (input) => {
              await addOrderItem({ ...input, orderId: order.id });
            }}
          />
        )}
        {voidingItem && order && (
          <VoidItemDialog
            key={voidingItem.id}
            order={order}
            item={voidingItem}
            canVoidSent={canVoidSent}
            onClose={() => setVoidingItemId(null)}
          />
        )}
        {wastingItem && order && (
          <SendToWasteDialog
            key={wastingItem.id}
            source="ORDER"
            orderId={order.id}
            itemId={wastingItem.id}
            itemName={wastingItem.name}
            tableLabel={formatTableLabel(order.table.tableNumber, order.table.mergedTableNumbers)}
            max={startedUnits(wastingItem)}
            unitPrice={wastingItem.unitPrice}
            onClose={() => setWastingItemId(null)}
          />
        )}
        {isVoidOrderOpen && order && (
          <VoidOrderDialog
            orderId={order.id}
            tableNumber={order.table.tableNumber}
            summary={{
              itemCount: activeItems.reduce((total, item) => total + activeUnits(item), 0),
              total: order.total,
            }}
            onClose={() => setIsVoidOrderOpen(false)}
            onVoided={() => router.push('/dashboard')}
          />
        )}
        {isSendDialogOpen && order && (
          <SendOrderDialog
            items={unsentItems}
            result={fireOrder.data}
            isPending={isMutating}
            startedGroup={startedGroup}
            onArrange={(items) => arrangeGroups({ orderId: order.id, items })}
            onConfirm={() => sendOrder(order.id)}
            onClose={() => {
              setIsSendDialogOpen(false);
              fireOrder.reset();
            }}
          />
        )}
      </Sheet>
    </section>
  );
}
