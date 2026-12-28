'use client';

import './dispatch-display.css';

import type { DispatchBoardResponse, DispatchCooking, DispatchOrder } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { formatTableLabel } from '@rms/shared';
import Link from 'next/link';
import { type ReactElement, useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';

import usePermissionGuard from '@/hooks/auth/usePermissionGuard';
import usePermissions from '@/hooks/auth/usePermissions';
import useQrRealtime from '@/hooks/useQrRealtime';
import { useDispatchBoard, useSendDispatch } from '@/services/api/requests/dispatch';

import { useFullscreen, useNow, useStationTheme } from '../StationDisplay/hooks';
import { formatClock } from '../StationDisplay/mapper';
import { useColumnCount, useSectionFilter, useSlipColumns } from './hooks';
import { filterBySections, isFullyVoided, slipUrgency, stillCookingText } from './mapper';
import TicketSlip, { type SlipPhase } from './TicketSlip';

/** The stamp stays readable for about half a second, then the slip slides off the rail. */
const STAMP_MS = 550;
const LEAVE_MS = 350;

const EMPTY_BOARD: Omit<DispatchBoardResponse, 'settings'> = {
  sections: [],
  ready: [],
  cooking: [],
};

type HandledSlip = { order: DispatchOrder; phase: SlipPhase };

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });

function tables(count: number): string {
  return `${count} ${count === 1 ? 'table' : 'tables'}`;
}

function CookingTicket({ ticket, now }: { ticket: DispatchCooking; now: number }): ReactElement {
  const minutes = Math.max(0, Math.floor((now - Date.parse(ticket.sentAt)) / 60_000));
  return (
    <li className="dsp-cook">
      <b>{formatTableLabel(ticket.table.tableNumber, ticket.table.mergedTableNumbers)}</b>
      {ticket.destination === 'KITCHEN' ? 'Kitchen' : 'Bar'},{' '}
      {ticket.status === 'PENDING' ? 'not started' : `${minutes} min`}
    </li>
  );
}

/** REST-180: the full-screen board at the dispatch table, one printed slip per ready order. */
export default function DispatchDisplay(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.KOT_DISPATCH]);
  const { can } = usePermissions();
  const board = useDispatchBoard(allowed);
  // The live channel refuses roles without kot:read; they still get the regular refresh.
  useQrRealtime(allowed && can(Permission.KOT_READ));
  const { mutateAsync: sendDispatch } = useSendDispatch();
  const [theme, toggleTheme] = useStationTheme('dispatch');
  const [fullscreen, toggleFullscreen] = useFullscreen();
  const now = useNow();
  // Slips being sent stay as they were tapped until their stamp has been seen.
  const [handled, setHandled] = useState<ReadonlyMap<string, HandledSlip>>(new Map());

  const { sections, ready, cooking } = board.data ?? EMPTY_BOARD;
  const { selected, toggle, clear } = useSectionFilter(sections);
  const visible = useMemo(() => {
    const waiting = ready.filter(({ orderId }) => !handled.has(orderId));
    const orders = [...waiting, ...[...handled.values()].map(({ order }) => order)];
    return filterBySections(orders, selected).sort((a, b) =>
      a.readySince.localeCompare(b.readySince),
    );
  }, [ready, handled, selected]);
  const [columnsRef, columnCount] = useColumnCount();
  const columns = useSlipColumns(visible, columnCount, selected.join(','));

  const send = useCallback(
    async (order: DispatchOrder): Promise<void> => {
      const { orderId } = order;
      const setPhase = (phase: SlipPhase | null): void =>
        setHandled((current) => {
          const next = new Map(current);
          if (phase) next.set(orderId, { order, phase });
          else next.delete(orderId);
          return next;
        });
      setPhase('sending');
      try {
        await sendDispatch({ orderId, kotIds: order.tickets.map(({ id }) => id) });
      } catch {
        // The request hook shows the error and refreshes the board.
        setPhase(null);
        return;
      }
      const table = formatTableLabel(order.table.tableNumber, order.table.mergedTableNumbers);
      toast.success(`Table ${table} ${isFullyVoided(order) ? 'cleared' : 'sent'}`);
      setPhase('sent');
      await wait(STAMP_MS);
      setPhase('leaving');
      await wait(LEAVE_MS);
      setPhase(null);
    },
    [sendDispatch],
  );

  if (!allowed) return null;

  const offline = board.isError;
  const settings = board.data?.settings;
  const off = settings !== undefined && !settings.kitchenEnabled && !settings.barEnabled;
  const shownCooking = filterBySections(cooking, selected);
  const readyShown = filterBySections(ready, selected).length;
  const hidden = ready.length - readyShown;
  const elsewhere = hidden > 0 ? `${hidden} more in other sections` : null;

  return (
    <div
      className="dsp min-h-[calc(100svh-var(--mobile-bottom-bar-height,0px))]"
      data-theme={theme}
      style={{ colorScheme: theme }}
    >
      <header className="dsp-header">
        <div>
          <h1>Dispatch</h1>
          {board.dataUpdatedAt > 0 && (
            <div role="status" className="dsp-sub">
              <span className={`dsp-live-dot ${offline ? 'dsp-off' : ''}`} aria-hidden />
              {offline ? 'Reconnecting, last update' : 'Live, updated'}{' '}
              {formatClock(board.dataUpdatedAt, true)}
            </div>
          )}
        </div>
        {settings && !off && (
          <div className="dsp-chips" role="group" aria-label="Filter by dining section">
            <button
              type="button"
              className="dsp-chip"
              aria-pressed={selected.length === 0}
              onClick={clear}
            >
              All sections<b>{ready.length}</b>
            </button>
            {sections.map(({ id, name }) => (
              <button
                key={id}
                type="button"
                className="dsp-chip"
                aria-pressed={selected.includes(id)}
                onClick={() => toggle(id)}
              >
                {name}
                <b>{filterBySections(ready, [id]).length}</b>
              </button>
            ))}
          </div>
        )}
        <div className="dsp-tools">
          <time className="dsp-clock" suppressHydrationWarning>
            {formatClock(now)}
          </time>
          <button type="button" className="dsp-tool" onClick={toggleTheme}>
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
          <button type="button" className="dsp-tool" onClick={toggleFullscreen}>
            {fullscreen ? 'Exit full screen' : 'Full screen'}
          </button>
        </div>
      </header>

      {settings && !off && (
        <section className="dsp-cooking" aria-labelledby="dispatch-cooking">
          <h2 id="dispatch-cooking">Still cooking</h2>
          {shownCooking.length > 0 ? (
            <ul>
              {shownCooking.map((ticket) => (
                <CookingTicket key={ticket.kotId} ticket={ticket} now={now} />
              ))}
            </ul>
          ) : (
            <span className="dsp-sub">
              {selected.length > 0 ? 'Nothing in these sections' : 'Nothing right now'}
            </span>
          )}
        </section>
      )}

      {offline && (
        <div role="alert" className="dsp-alert">
          <span>Can&apos;t reach the server.{board.data ? ' Showing the last update.' : ''}</span>
          <button
            type="button"
            disabled={board.isFetching}
            onClick={() => {
              void board.refetch();
            }}
          >
            Try again
          </button>
        </div>
      )}

      <main className="dsp-main">
        {board.isPending ? (
          <p role="status" className="dsp-empty">
            Loading orders…
          </p>
        ) : !board.data ? null : off ? (
          <div role="status" className="dsp-empty">
            <b>Dispatch is off</b>
            The kitchen and bar complete their own orders.
            {can(Permission.SETTINGS_READ) && (
              <div>
                <Link href="/restaurant/settings/dispatch">Open order dispatch settings</Link>
              </div>
            )}
          </div>
        ) : (
          <>
            <h2>
              Ready to go{' '}
              <span>
                · {tables(readyShown)}
                {readyShown > 1 && ', longest wait first'}
                {elsewhere && ` · ${elsewhere}`}
              </span>
            </h2>
            {visible.length === 0 ? (
              <div role="status" className="dsp-empty">
                <b>Nothing waiting</b>
                {elsewhere
                  ? `${tables(hidden)} waiting in other sections.`
                  : 'Orders appear here when the kitchen or bar marks them ready.'}
              </div>
            ) : (
              <>
                <div className="dsp-rail" aria-hidden />
                <div ref={columnsRef} className="dsp-columns">
                  {columns.map((orders, index) => (
                    <div key={index} className="dsp-column">
                      {orders.map((order) => (
                        <TicketSlip
                          key={order.orderId}
                          order={order}
                          urgency={slipUrgency(order.readySince, now)}
                          stillCooking={stillCookingText(order.orderId, cooking)}
                          phase={handled.get(order.orderId)?.phase}
                          disabled={offline}
                          onSend={send}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
