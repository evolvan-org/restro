'use client';

import type { DispatchItem, DispatchOrder } from '@rms/api-contract';
import { formatTableLabel } from '@rms/shared';
import { memo, type ReactElement } from 'react';

import { useNow } from '../StationDisplay/hooks';
import { formatClock, formatElapsed, type Urgency } from '../StationDisplay/mapper';
import { slipGroups, slipServingGroups, stillCookingText } from './mapper';

/** `sending`: waiting for the API. `sent`: stamped. `leaving`: moving off the rail. */
export type SlipPhase = 'sending' | 'sent' | 'leaving';

/** Owns the per-second tick so the slip itself only re-renders when its urgency changes. */
function WaitTimer({ readySince }: { readySince: string }): ReactElement {
  const now = useNow();
  return (
    <div className="dsp-wait" title={`Ready since ${formatClock(readySince)}`}>
      <span className="sr-only">Waiting </span>
      {formatElapsed(readySince, now)}
    </div>
  );
}

function Dish({ item }: { item: DispatchItem }): ReactElement {
  return (
    <li>
      <div className="dsp-dish">
        <span className="dsp-qty">{item.quantity}×</span>
        <span>
          {item.name}
          {item.quantity < item.totalQuantity && (
            <span className="dsp-of"> (of {item.totalQuantity})</span>
          )}
        </span>
      </div>
      {item.specialInstructions && <div className="dsp-note">** {item.specialInstructions} **</div>}
      {(item.coveredBy ?? []).map((cover, index) => (
        <div key={`${cover.tableNumber}-${index}`} className="dsp-cover">
          {cover.quantity}× covered by table {cover.tableNumber}&apos;s voided dish
        </div>
      ))}
    </li>
  );
}

/** One order's ready dishes, printed as a slip hanging from the rail. */
function TicketSlip({
  order,
  urgency,
  phase,
  disabled,
  onSend,
}: {
  order: DispatchOrder;
  urgency: Urgency;
  phase: SlipPhase | undefined;
  disabled: boolean;
  onSend: (order: DispatchOrder) => void;
}): ReactElement {
  const table = formatTableLabel(order.table.tableNumber, order.table.mergedTableNumbers);
  const stillCooking = stillCookingText(order.cookingCount);
  const stamped = phase === 'sent' || phase === 'leaving';
  const place = [slipServingGroups(order), order.table.section.name, order.captainName]
    .filter(Boolean)
    .join(' · ');

  return (
    <article
      aria-label={`Table ${table}`}
      className={`dsp-slip dsp-${urgency} ${phase === 'leaving' ? 'dsp-gone' : ''}`}
    >
      <div className="dsp-paper">
        <div className="dsp-top">
          <div className="dsp-num">{table}</div>
          <WaitTimer readySince={order.readySince} />
        </div>
        <div className="dsp-where" title={place}>
          {place}
        </div>
        {slipGroups(order).map(({ destination, items }) => (
          <ul
            key={destination}
            className="dsp-group"
            aria-label={destination === 'KITCHEN' ? 'Kitchen' : 'Bar'}
          >
            {items.map((item) => (
              <Dish key={item.kotItemId} item={item} />
            ))}
          </ul>
        ))}
        <div className="dsp-action">
          {stillCooking && <div className="dsp-more">{stillCooking}</div>}
          <button
            type="button"
            className="dsp-send"
            disabled={disabled || phase !== undefined}
            onClick={() => onSend(order)}
            aria-label={`Send to table ${table}`}
          >
            {phase === 'sending' ? 'Sending…' : 'Send to table'}
          </button>
        </div>
      </div>
      {stamped && (
        <div className="dsp-stamp" aria-hidden>
          SENT
        </div>
      )}
    </article>
  );
}

export default memo(TicketSlip);
