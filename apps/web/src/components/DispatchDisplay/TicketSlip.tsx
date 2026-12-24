'use client';

import type { DispatchOrder, KotItem } from '@rms/api-contract';
import { formatTableLabel } from '@rms/shared';
import { memo, type ReactElement } from 'react';

import { useNow } from '../StationDisplay/hooks';
import { formatClock, formatElapsed, type Urgency } from '../StationDisplay/mapper';
import { activeUnits, isFullyVoided, slipGroups } from './mapper';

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

function Dish({ item }: { item: KotItem }): ReactElement {
  const active = activeUnits(item);
  const voided = item.voidedQuantity ?? 0;
  return (
    <li>
      {active > 0 && (
        <div className="dsp-dish">
          <span className="dsp-qty">{active}×</span>
          <span>{item.name}</span>
        </div>
      )}
      {voided > 0 && (
        <div className="dsp-dish dsp-void">
          <span className="dsp-qty">{voided}×</span>
          <span>{item.name} (voided)</span>
        </div>
      )}
      {item.specialInstructions && <div className="dsp-note">** {item.specialInstructions} **</div>}
      {(item.coveredBy ?? []).map((cover, index) => (
        <div key={`${cover.tableNumber}-${index}`} className="dsp-cover">
          {cover.quantity}× covered by table {cover.tableNumber}&apos;s voided dish
        </div>
      ))}
    </li>
  );
}

/** One order's ready tickets, printed as a slip hanging from the rail. */
function TicketSlip({
  order,
  urgency,
  stillCooking,
  phase,
  disabled,
  onSend,
}: {
  order: DispatchOrder;
  urgency: Urgency;
  stillCooking: string | null;
  phase: SlipPhase | undefined;
  disabled: boolean;
  onSend: (order: DispatchOrder) => void;
}): ReactElement {
  const table = formatTableLabel(order.table.tableNumber, order.table.mergedTableNumbers);
  const cleared = isFullyVoided(order);
  const stamped = phase === 'sent' || phase === 'leaving';
  const place = [order.table.section.name, order.captainName].filter(Boolean).join(' · ');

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
              <Dish key={item.id} item={item} />
            ))}
          </ul>
        ))}
        <div className="dsp-action">
          {stillCooking && <div className="dsp-more">{stillCooking} still cooking</div>}
          <button
            type="button"
            className="dsp-send"
            disabled={disabled || phase !== undefined}
            onClick={() => onSend(order)}
            aria-label={cleared ? `Clear table ${table}` : `Send to table ${table}`}
          >
            {phase === 'sending' ? 'Sending…' : cleared ? 'Clear' : 'Send to table'}
          </button>
        </div>
      </div>
      {stamped && (
        <div className="dsp-stamp" aria-hidden>
          {cleared ? 'CLEARED' : 'SENT'}
        </div>
      )}
    </article>
  );
}

export default memo(TicketSlip);
