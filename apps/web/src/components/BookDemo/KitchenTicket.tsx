'use client';

import { useReducedMotion } from 'motion/react';
import * as motion from 'motion/react-client';
import { type ReactElement, useEffect, useState } from 'react';

export type TicketField =
  'name' | 'restaurantName' | 'city' | 'outletCount' | 'phone' | 'email' | 'message';

export type TicketData = Record<Exclude<TicketField, 'outletCount'>, string> & {
  outletCount: number | undefined;
};

const ROWS: { key: TicketField; label: string }[] = [
  { key: 'name', label: 'GUEST' },
  { key: 'restaurantName', label: 'VENUE' },
  { key: 'city', label: 'CITY' },
  { key: 'outletCount', label: 'OUTLETS' },
  { key: 'phone', label: 'PHONE' },
  { key: 'email', label: 'EMAIL' },
  { key: 'message', label: 'NOTE' },
];

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const ZIGZAG =
  'conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) 50% / 20px 100%';

function Dash(): ReactElement {
  return <div className="my-3 border-t border-dashed border-[#1c1410]/35" />;
}

function Row({
  label,
  value,
  active,
}: {
  label: string;
  value: string;
  active: boolean;
}): ReactElement {
  return (
    <div
      className={`-mx-2 flex gap-3 rounded px-2 py-[3px] transition-colors duration-200 ${
        active ? 'bg-[#f59e0b]/30' : ''
      }`}
    >
      <span className="w-[68px] flex-none text-[#1c1410]/55">{label}</span>
      <span className="min-w-0 break-words">
        {value ? (
          <span className="font-bold">{value}</span>
        ) : (
          <span className="text-[#1c1410]/30">· · · · ·</span>
        )}
        {active && (
          <span className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-[#b45309]" />
        )}
      </span>
    </div>
  );
}

/**
 * A kitchen order ticket that fills in live as the visitor types, hanging from a pass rail. When
 * the request is sent it gets stamped. Purely decorative: the form carries the real status.
 */
export default function KitchenTicket({
  data,
  active,
  sent,
}: {
  data: TicketData;
  active: TicketField | null;
  sent: boolean;
}): ReactElement {
  const reduce = useReducedMotion();
  const [stamp, setStamp] = useState('');

  useEffect(() => {
    const d = new Date();
    const date = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    setStamp(`${date.toUpperCase()} · ${time}`);
  }, []);

  const outlets =
    typeof data.outletCount === 'number' && Number.isFinite(data.outletCount)
      ? `×${data.outletCount}`
      : '';
  const valueOf = (key: TicketField): string =>
    key === 'outletCount'
      ? outlets
      : key === 'message'
        ? data.message.trim().slice(0, 90)
        : data[key].trim();

  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-[380px] select-none">
      <div className="relative z-30 -mx-7 h-3.5 rounded-full bg-gradient-to-b from-[#6b5a4d] to-[#2b211b] shadow-[0_8px_18px_rgba(0,0,0,.5)]" />

      <motion.div
        className="relative z-20 -mt-1.5 origin-top"
        style={{ rotate: -1.2 }}
        animate={reduce ? undefined : { rotate: [-1.6, -0.4, -1.6] }}
        transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
      >
        <div className="absolute top-0 left-1/2 z-40 h-7 w-3 -translate-x-1/2 rounded-b bg-gradient-to-b from-[#8a7666] to-[#4a3b31]" />
        <div className="drop-shadow-[0_40px_40px_rgba(0,0,0,.55)]">
          <div
            className="relative bg-[#fffbf5] px-[26px] pt-11 pb-14 text-[12.5px] leading-[1.55] text-[#1c1410]"
            style={{ fontFamily: MONO, WebkitMask: ZIGZAG, mask: ZIGZAG }}
          >
            <div className="text-center">
              <p className="text-base font-bold tracking-[0.28em]">RESTRO</p>
              <p className="text-[11px] tracking-[0.2em] text-[#1c1410]/55">DEMO ORDER TICKET</p>
              <p className="mt-1 text-[11px] text-[#1c1410]/55">{stamp || ' '}</p>
            </div>
            <Dash />
            <p className="mb-1 text-[11px] tracking-[0.2em] text-[#1c1410]/55">TABLE · YOU</p>
            {ROWS.map((r) => (
              <Row key={r.key} label={r.label} value={valueOf(r.key)} active={active === r.key} />
            ))}
            <Dash />
            <ul className="font-bold">
              <li>1× Live walkthrough</li>
              <li>1× Restro AI floor tour</li>
              <li>1× Your questions, answered</li>
            </ul>
            <Dash />
            <div className="flex items-center justify-between text-[11px] tracking-[0.14em]">
              <span className="text-[#1c1410]/55">STATUS</span>
              <span className="flex items-center gap-1.5 font-bold">
                <span
                  className={`size-2 rounded-full ${sent ? 'bg-[#16a34a]' : 'animate-pulse bg-[#f59e0b]'}`}
                />
                {sent ? 'ON THE PASS' : 'AWAITING ORDER'}
              </span>
            </div>
            <div className="mt-4 flex h-9 items-end justify-center gap-[2px] opacity-80">
              {Array.from({ length: 44 }).map((_, i) => (
                <span
                  key={i}
                  className="block bg-[#1c1410]"
                  style={{ width: i % 5 === 0 ? 3 : 1.5, height: `${55 + ((i * 37) % 45)}%` }}
                />
              ))}
            </div>
          </div>
        </div>

        {sent && (
          <motion.div
            className="absolute top-[44%] left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 rounded-md border-[3px] border-[#16a34a] px-4 py-1.5 text-2xl font-bold tracking-[0.2em] text-[#16a34a] mix-blend-multiply"
            style={{ fontFamily: MONO }}
            initial={reduce ? { opacity: 1, rotate: -12 } : { opacity: 0, scale: 2.4, rotate: -22 }}
            animate={{ opacity: 1, scale: 1, rotate: -12 }}
            transition={{ type: 'spring', stiffness: 420, damping: 18, delay: 0.15 }}
          >
            RECEIVED
          </motion.div>
        )}
      </motion.div>
    </div>
  );
}
