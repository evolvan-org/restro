'use client';

import type { Transition } from 'motion/react';
import * as m from 'motion/react-m';
import type { CSSProperties, ReactNode } from 'react';

import { useShowBookDemoModal } from '@/store/hooks/modal';

import type { TileStatus } from './content';
import Icon from './Icon';
import { BG } from './tokens';

export const cx = (...parts: (string | false | null | undefined)[]): string =>
  parts.filter(Boolean).join(' ');

// ---------------------------------------------------------------- buttons
/** Landing CTA that opens the "Book a demo" modal; styled by the caller (usually `btn()`). */
export function BookDemoButton({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const showBookDemo = useShowBookDemoModal();
  return (
    <button type="button" className={className} onClick={showBookDemo}>
      {children}
    </button>
  );
}

type BtnVariant = 'primary' | 'outline' | 'outlineClear';
type BtnSize = 'md' | 'lg' | 'sm';

const BTN_BASE =
  'group inline-flex items-center justify-center gap-1.5 whitespace-nowrap border font-medium cursor-pointer transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rs-c4';
const BTN_VARIANT: Record<BtnVariant, string> = {
  primary: 'border-transparent bg-rs-primary text-rs-pfg hover:opacity-80',
  outline:
    'border-rs-border bg-rs-bg text-rs-fg shadow-[0_1px_2px_rgba(0,0,0,.05)] hover:bg-rs-muted',
  outlineClear:
    'border-rs-border bg-transparent text-rs-fg shadow-[0_1px_2px_rgba(0,0,0,.05)] hover:bg-rs-muted',
};
const BTN_SIZE: Record<BtnSize, string> = {
  md: 'h-9 px-3 rounded-[5px] text-sm',
  lg: 'h-12 px-5 rounded-[7px] text-[15px]',
  sm: 'h-8 px-3 rounded-[5px] text-[13px]',
};

export const btn = (variant: BtnVariant = 'primary', size: BtnSize = 'md'): string =>
  cx(BTN_BASE, BTN_VARIANT[variant], BTN_SIZE[size]);

/** Arrow that nudges right when its button is hovered. */
export function ArrowIcon() {
  return (
    <Icon
      name="arrowRight"
      className="transition-transform duration-200 group-hover:translate-x-[3px]"
    />
  );
}

// ---------------------------------------------------------------- small pieces
export function Spark({
  size = 28,
  radius = 8,
  icon = 'sparkles',
  iconSize = 13,
  className,
}: {
  size?: number;
  radius?: number;
  icon?: 'sparkles' | 'camera' | 'search' | 'trash';
  iconSize?: number;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-grid flex-none place-items-center bg-rs-primary text-rs-pfg',
        className,
      )}
      style={{ width: size, height: size, borderRadius: radius }}
    >
      <Icon name={icon} size={iconSize} />
    </span>
  );
}

type PillTone = 'green' | 'blue' | 'red' | 'slate' | 'amber';
const PILL_TONE: Record<PillTone, string> = {
  green: 'bg-[#dcfce7] text-[#15803d]',
  blue: 'bg-[#dbeafe] text-[#1d4ed8]',
  red: 'bg-[#fee2e2] text-[#b91c1c]',
  slate: 'bg-[#e2e8f0] text-[#334155]',
  amber: 'bg-[#fef3c7] text-[#92400e]',
};
/** On dark grounds green and amber pills switch to translucent fills. */
const PILL_TONE_DARK: Partial<Record<PillTone, string>> = {
  green: 'bg-[rgba(74,222,128,.2)] text-[#86efac]',
  amber: 'bg-[rgba(251,191,36,.2)] text-[#fcd34d]',
};

export function Pill({
  tone,
  dark,
  className,
  style,
  children,
}: {
  tone: PillTone;
  dark?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium',
        (dark && PILL_TONE_DARK[tone]) || PILL_TONE[tone],
        className,
      )}
      style={style}
    >
      {children}
    </span>
  );
}

export function Chip({
  color,
  on,
  glass,
  children,
  count,
}: {
  color?: string;
  on?: boolean;
  glass?: boolean;
  children: ReactNode;
  count: number;
}) {
  return (
    <span
      className={cx(
        'inline-flex h-9 flex-none items-center gap-2 whitespace-nowrap rounded-full border px-3 text-[13px] font-medium',
        on ? 'border-rs-primary bg-rs-primary text-rs-pfg' : 'border-rs-border bg-rs-bg',
        glass && 'bg-rs-c1/55 backdrop-blur-[10px]',
      )}
    >
      {color && <span className="size-2.5 rounded-full" style={{ background: color }} />}
      {children}{' '}
      <span
        className={cx(
          'rounded-full px-1.5 text-xs font-semibold tabular-nums',
          on ? 'bg-[color-mix(in_oklab,var(--rs-pfg)_22%,var(--rs-primary))]' : 'bg-rs-n1',
        )}
      >
        {count}
      </span>
    </span>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[.14em] text-rs-mfg before:h-0.5 before:w-[18px] before:rounded-[1px] before:bg-rs-c4 before:content-['']">
      {children}
    </p>
  );
}

export const H1 =
  'm-0 text-[clamp(46px,7.6vw,104px)] font-extrabold leading-[.94] tracking-[-.055em]';
export const H2 = 'm-0 text-[clamp(34px,5vw,60px)] font-bold leading-[1.02] tracking-[-.04em]';
export const LEAD = 'm-0 text-lg leading-[1.6] text-rs-mfg';
export const WRAP = 'mx-auto max-w-[1240px] px-6 max-[380px]:px-4';
export const CARD_SHADOW = 'shadow-[0_30px_60px_-40px_rgba(0,0,0,.25)]';

/** Headline text with the design's top-to-accent gradient fill. */
export function Grad({ children }: { children: ReactNode }) {
  return (
    <span className="bg-clip-text text-transparent" style={{ backgroundImage: BG.textGrad }}>
      {children}
    </span>
  );
}

/** Eyebrow + two-tone headline on the left, lead paragraph on the right. */
export function SectionHead({
  eyebrow,
  title,
  dim,
  lead,
}: {
  eyebrow: string;
  title: ReactNode;
  dim?: string;
  lead: string;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-16 gap-y-6">
      <div className="flex flex-[1_1_560px] flex-col gap-5">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h2 className={H2}>
          {title}
          {dim && (
            <>
              <br />
              <span className="text-rs-n4">{dim}</span>
            </>
          )}
        </h2>
      </div>
      <p className={cx(LEAD, 'flex-[0_1_380px] text-base')}>{lead}</p>
    </div>
  );
}

// ---------------------------------------------------------------- floor tile
type Tone = { bg: string; bd: string; lb: string; st: string };
const TONE_LIGHT: Record<TileStatus, Tone> = {
  AVAILABLE: { bg: '#f0fdf4', bd: '#bbf7d0', lb: '#15803d', st: '#22c55e' },
  OCCUPIED: { bg: '#f1f5f9', bd: '#cbd5e1', lb: '#334155', st: '#64748b' },
  RESERVED: { bg: '#eff6ff', bd: '#bfdbfe', lb: '#1d4ed8', st: '#3b82f6' },
  NEEDS_CLEANING: { bg: '#fef2f2', bd: '#fecaca', lb: '#b91c1c', st: '#ef4444' },
};
const TONE_DARK: Record<TileStatus, Tone> = {
  AVAILABLE: { bg: 'rgba(5,46,22,.3)', bd: '#14532d', lb: '#86efac', st: '#22c55e' },
  OCCUPIED: { bg: 'rgba(15,23,42,.4)', bd: '#334155', lb: '#cbd5e1', st: '#64748b' },
  RESERVED: { bg: 'rgba(23,37,84,.3)', bd: '#1e3a8a', lb: '#93c5fd', st: '#3b82f6' },
  NEEDS_CLEANING: { bg: 'rgba(69,10,10,.3)', bd: '#7f1d1d', lb: '#fca5a5', st: '#ef4444' },
};

/** Needs cleaning → Available over 8 s, holding each state (the board's T7). */
const CYCLE: Transition = {
  duration: 8,
  repeat: Infinity,
  times: [0, 0.48, 0.52, 1],
  ease: 'linear',
};
const swap = (a: string, b: string) => [a, a, b, b];

export interface TileProps {
  no: string;
  cap: number;
  status: TileStatus;
  label: string;
  time: string;
  sub: ReactNode;
  dark?: boolean;
  /** Selected ring (AI pick). */
  selected?: boolean;
  /** Amber attention ring + "!" badge. */
  attention?: boolean;
  /** Pulsing "ready to serve" ring + "✓" badge. */
  ready?: boolean;
  /** Animate Needs cleaning → Available. */
  cycle?: boolean;
  /** Fills its grid cell below 640px (the mobile board), fixed 112px card otherwise. */
  fluid?: boolean;
}

/** The app's floor-board tile (FloorTile), drawn for the landing page. */
export function Tile({
  no,
  cap,
  status,
  label,
  time,
  sub,
  dark,
  selected,
  attention,
  ready,
  cycle,
  fluid,
}: TileProps) {
  const tones = dark ? TONE_DARK : TONE_LIGHT;
  const t = tones[status];
  const ring = selected
    ? 'shadow-[0_0_0_2px_var(--rs-bg),0_0_0_4px_var(--rs-fg)]'
    : attention
      ? 'shadow-[0_0_0_2px_#f59e0b]'
      : 'hover:shadow-[0_4px_6px_-1px_rgba(0,0,0,.1),0_2px_4px_-2px_rgba(0,0,0,.1)]';
  const from = tones.NEEDS_CLEANING;
  const to = tones.AVAILABLE;

  return (
    <m.div
      className={cx(
        'relative flex min-h-[120px] flex-none flex-col rounded-xl border px-[11px] py-2.5 text-left transition-[translate,box-shadow] duration-200 hover:-translate-y-0.5',
        // Fixed-width card for the hero and desktop board. Fluid cards fill their grid cell below
        // 640px and never get a fixed width there, so narrow phones can't make them overlap.
        fluid
          ? 'w-[112px] min-w-0 max-[640px]:w-full max-[640px]:min-h-[92px] max-[640px]:px-2.5 max-[640px]:py-2'
          : 'w-[112px] max-[380px]:w-[104px]',
        ring,
      )}
      style={{ backgroundColor: t.bg, borderColor: t.bd }}
      animate={
        cycle
          ? { backgroundColor: swap(from.bg, to.bg), borderColor: swap(from.bd, to.bd) }
          : undefined
      }
      transition={cycle ? CYCLE : undefined}
    >
      {ready && (
        <m.span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-1 rounded-[inherit] border-2 border-[#d97706]"
          animate={{ opacity: [1, 0.25, 1] }}
          transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
        />
      )}
      {(attention || ready) && (
        <span
          aria-hidden="true"
          className="absolute -right-[7px] -top-[7px] grid size-5 place-items-center rounded-full border-2 border-rs-bg bg-[#f59e0b] text-[11px] font-bold leading-none text-[#1c1917]"
        >
          {ready ? '✓' : '!'}
        </span>
      )}
      <div className="flex items-start justify-between">
        <span className="text-lg font-bold leading-none">{no}</span>
        <span className="flex items-center gap-0.5 text-xs text-rs-n6">
          <Icon name="users" size={12} />
          {cap}
        </span>
      </div>
      {cycle ? (
        // Both labels share one grid cell, so the cell grows to fit the longer one (it can wrap
        // onto two lines in a narrow card) instead of spilling out of the card.
        <span className="mt-1 grid text-[11px] font-semibold uppercase leading-tight tracking-[.025em] [&>*]:[grid-area:1/1]">
          <m.span style={{ color: from.lb }} animate={{ opacity: [1, 1, 0, 0] }} transition={CYCLE}>
            Needs cleaning
          </m.span>
          <m.span
            style={{ color: to.lb, opacity: 0 }}
            animate={{ opacity: [0, 0, 1, 1] }}
            transition={CYCLE}
          >
            Available
          </m.span>
        </span>
      ) : (
        <span
          className="mt-1 text-[11px] font-semibold uppercase leading-tight tracking-[.025em]"
          style={{ color: t.lb }}
        >
          {label}
        </span>
      )}
      <div className="mt-auto">
        <span className="block text-[15px] font-semibold tabular-nums">{time}</span>
        <span className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap text-xs text-rs-n6">
          {sub}
        </span>
        <m.span
          className="mt-[5px] block h-[3px] rounded-full"
          style={{ backgroundColor: t.st }}
          animate={cycle ? { backgroundColor: swap(from.st, to.st) } : undefined}
          transition={cycle ? CYCLE : undefined}
        />
      </div>
    </m.div>
  );
}

/** Round captain avatar with initials. */
export function Avatar({ ini, size = 16 }: { ini: string; size?: number }) {
  return (
    <span
      className="grid flex-none place-items-center rounded-full bg-rs-primary font-bold text-rs-pfg"
      style={{ width: size, height: size, fontSize: size > 20 ? 11 : 8 }}
    >
      {ini}
    </span>
  );
}
