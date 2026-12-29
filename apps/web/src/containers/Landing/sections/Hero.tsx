'use client';

import { TRIAL_DAYS } from '@rms/entitlements';
import { animate, useReducedMotion } from 'motion/react';
import * as m from 'motion/react-m';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import {
  ASK_TILES,
  BOOK_DEMO_HREF,
  FREE_TRIAL_HREF,
  LEGEND,
  MARQUEE,
  ROTATING_PHRASES,
} from '../content';
import HeroStage from '../HeroStage';
import Icon from '../Icon';
import { loop } from '../motion';
import SiteHeader from '../SiteHeader';
import { BG, DARK, EASE_OUT } from '../tokens';
import { ArrowIcon, btn, Chip, cx, Grad, H1, LEAD, Spark, Tile, WRAP } from '../ui';

const QUESTION = 'Which tables free up in the next 15 minutes?';
/** The ask bar's answer cards appear once the question has finished typing. */
const ANSWER_DELAYS = [3.3, 3.5, 4] as const;

/** Types the question out letter by letter after a short pause, then blinks a caret. */
function TypedQuestion() {
  const reduce = useReducedMotion();
  const [count, setCount] = useState(reduce ? QUESTION.length : 0);

  useEffect(() => {
    if (reduce) {
      setCount(QUESTION.length);
      return;
    }
    const controls = animate(0, QUESTION.length, {
      duration: 2.4,
      delay: 0.8,
      ease: 'linear',
      onUpdate: (v) => setCount(Math.round(v)),
    });
    return () => controls.stop();
  }, [reduce]);

  return (
    <span className="min-w-0">
      <span className="sr-only">{QUESTION}</span>
      <span aria-hidden="true">
        {QUESTION.slice(0, count)}
        <m.span
          className="ml-0.5 inline-block h-[18px] w-0.5 bg-rs-fg align-[-3px]"
          animate={{ opacity: [1, 1, 0, 0] }}
          transition={loop(1, { times: [0, 0.5, 0.5, 1] })}
        />
      </span>
    </span>
  );
}

/** "…AI that already knows the [best table to seat.]" — the last words roll every 3 s. */
function RotatingPhrase() {
  const ys = [0, 0, -1.3, -1.3, -2.6, -2.6, -3.9, -3.9, -5.2].map((v) => `${v}em`);
  return (
    <span className="inline-block h-[1.3em] overflow-hidden align-bottom leading-[1.3em]">
      <m.span
        className="flex flex-col"
        animate={{ y: ys }}
        transition={loop(12, {
          times: [0, 0.2, 0.25, 0.45, 0.5, 0.7, 0.75, 0.95, 1],
          ease: [0.7, 0, 0.2, 1],
        })}
      >
        {ROTATING_PHRASES.map((p, i) => (
          <span
            key={i}
            aria-hidden={i > 0 ? true : undefined}
            className="h-[1.3em] font-semibold text-[color-mix(in_oklab,var(--rs-c4)_45%,var(--rs-fg))]"
          >
            {p}
          </span>
        ))}
      </m.span>
    </span>
  );
}

/** Appears in place after `delay` seconds. */
function Appear({
  delay,
  className,
  children,
}: {
  delay: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <m.div
      className={className}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, ease: EASE_OUT, delay }}
    >
      {children}
    </m.div>
  );
}

/** Hero: 3D restaurant on the right, headline + "Ask Restro" bar on the left. */
export function Hero() {
  return (
    <section
      className="relative isolate flex min-h-[940px] flex-col bg-rs-bg text-rs-fg max-[640px]:min-h-0"
      style={DARK}
    >
      <HeroStage />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-[1] max-[1100px]:!bg-rs-c1/55 max-[1100px]:!bg-none"
        style={{ background: BG.heroFade }}
      />

      <SiteHeader />

      <div
        className={cx(
          WRAP,
          'flex w-full flex-1 flex-col justify-center gap-7 pb-[120px] pt-10 max-[640px]:pb-[72px] max-[640px]:pt-6',
        )}
      >
        <a
          href="#ai"
          className="relative inline-flex h-8 items-center gap-1.5 self-start overflow-hidden whitespace-nowrap rounded-full border border-rs-border bg-white/[.04] px-3.5 text-[13px] font-medium text-rs-fg"
        >
          <Icon name="sparkles" size={14} />
          Restro AI watches every table with you
          <m.span
            aria-hidden="true"
            className="absolute inset-0 bg-[linear-gradient(100deg,transparent_30%,rgba(255,255,255,.18)_50%,transparent_70%)]"
            initial={{ x: '-100%' }}
            animate={{ x: ['-100%', '-100%', '100%', '100%'] }}
            transition={loop(4, { times: [0, 0.4, 0.8, 1], ease: 'easeInOut' })}
          />
        </a>
        <h1 className={H1} style={{ maxWidth: 760 }}>
          The restaurant
          <br />
          <Grad>one step ahead.</Grad>
        </h1>
        <p className={LEAD} style={{ maxWidth: 560 }}>
          Floor, kitchen, bar, billing and store in one system, with AI that already knows the{' '}
          <RotatingPhrase />
        </p>

        <div className="mt-2 max-w-[600px] rounded-2xl border border-white/[.14] bg-rs-glass shadow-[0_30px_80px_-30px_rgba(0,0,0,.9)] backdrop-blur-[18px] backdrop-saturate-[1.4]">
          <div className="flex items-center gap-3 px-[18px] py-4 text-base max-[640px]:items-start max-[640px]:text-[15px]">
            <Spark size={26} iconSize={13} />
            <TypedQuestion />
          </div>
          <div className="flex flex-wrap gap-3.5 px-[18px] pb-4 pt-1.5">
            {ASK_TILES.map((t, i) => (
              <Appear key={t.no} delay={ANSWER_DELAYS[i] ?? 3.3}>
                <Tile
                  dark
                  no={t.no}
                  cap={t.cap}
                  status={t.status}
                  label={t.st}
                  time={t.time}
                  sub={t.sub}
                  selected={t.selected}
                  attention={t.attention}
                />
              </Appear>
            ))}
            <Appear
              delay={ANSWER_DELAYS[2]}
              className="flex flex-[1_1_160px] flex-col justify-center gap-2.5 text-sm leading-normal max-[640px]:basis-full"
            >
              <span>
                <b>T7</b> is ready in about 4 min. Hold it for <b>Sharma ×4</b>?
              </span>
              <span className="flex gap-2">
                <button className={btn('primary', 'sm')} type="button">
                  Hold T7
                </button>
                <button className={btn('outlineClear', 'sm')} type="button">
                  Not now
                </button>
              </span>
            </Appear>
          </div>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3">
          <Link
            href={FREE_TRIAL_HREF}
            className={cx(
              btn('primary', 'lg'),
              'min-w-0 flex-1 sm:flex-none max-[380px]:px-3 max-[380px]:text-sm',
            )}
          >
            Start free trial <ArrowIcon />
          </Link>
          <Link
            className={cx(
              btn('outlineClear', 'lg'),
              'flex-none max-[380px]:px-3 max-[380px]:text-sm',
            )}
            href={BOOK_DEMO_HREF}
          >
            Book a demo
          </Link>
        </div>
        <p className="-mt-3 text-sm text-rs-mfg">
          Free for {TRIAL_DAYS} days. No payment needed to start.
        </p>
      </div>

      <div className="absolute right-6 top-24 flex items-center gap-2 text-xs text-rs-mfg max-[900px]:hidden">
        <span className="size-1.5 rounded-full bg-[#22c55e]" />
        Live floor · Main dining room
      </div>
      <div className="absolute bottom-10 right-6 flex max-w-[540px] flex-wrap justify-end gap-2 max-[900px]:hidden">
        {LEGEND.map((l) => (
          <Chip key={l.label} color={l.color} count={l.count} glass>
            {l.label}
          </Chip>
        ))}
      </div>
    </section>
  );
}

/** Endless strip of module names under the hero. */
export function Marquee() {
  return (
    <section className="border-b border-rs-border py-6">
      <div
        className="flex overflow-hidden"
        aria-label="Platform modules"
        style={{ maskImage: BG.edgeMask, WebkitMaskImage: BG.edgeMask }}
      >
        {[0, 1].map((copy) => (
          <m.div
            key={copy}
            className="flex flex-none gap-12 pr-12"
            aria-hidden={copy === 1 ? true : undefined}
            animate={{ x: ['0%', '-100%'] }}
            transition={loop(40)}
          >
            {MARQUEE.map((item) => (
              <span
                key={item}
                className="inline-flex items-center gap-3 whitespace-nowrap text-[15px] font-medium text-rs-mfg before:size-[5px] before:rounded-full before:bg-current before:opacity-50 before:content-['']"
              >
                {item}
              </span>
            ))}
          </m.div>
        ))}
      </div>
    </section>
  );
}
