'use client';

import { useScroll, useTransform } from 'motion/react';
import * as m from 'motion/react-m';
import { useRef } from 'react';

import { BOARD, BOARD_CHIPS, type BoardTile, STATUS_LABEL } from '../content';
import Icon from '../Icon';
import { Reveal } from '../motion';
import { BG, EASE_OUT } from '../tokens';
import { Avatar, btn, Chip, cx, SectionHead, Spark, Tile, WRAP } from '../ui';

function BoardTileView({ t }: { t: BoardTile }) {
  const ready = t.flag === 'ready';
  const cycle = t.status === 'CYCLE';
  return (
    <Tile
      no={t.no}
      cap={t.cap}
      status={t.status === 'CYCLE' ? 'NEEDS_CLEANING' : t.status}
      label={cycle ? '' : STATUS_LABEL[t.status as keyof typeof STATUS_LABEL]}
      time={t.time}
      sub={
        t.initials && !ready ? (
          <>
            <Avatar ini={t.initials} />
            {t.sub}
          </>
        ) : ready ? (
          '2 ready to serve'
        ) : (
          t.sub
        )
      }
      cycle={cycle}
      selected={cycle}
      attention={t.flag === 'att'}
      ready={ready}
      fluid
    />
  );
}

const FLOAT =
  'absolute z-[3] rounded-[14px] border border-[color-mix(in_srgb,var(--rs-c2)_12%,transparent)] px-4 py-3.5 text-rs-od-fg shadow-[0_24px_60px_-20px_rgba(0,0,0,.6)] backdrop-blur-[16px] max-[640px]:hidden';

/** A card that bobs gently beside the board. */
function FloatCard({
  className,
  delay,
  children,
}: {
  className: string;
  delay: number;
  children: React.ReactNode;
}) {
  return (
    <m.div
      className={cx(FLOAT, className)}
      style={{ background: BG.floatCard }}
      animate={{ y: [0, -10, 0] }}
      transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut', delay }}
    >
      {children}
    </m.div>
  );
}

/** "The floor board": the live board mock-up, tilted until scrolled in, with floating AI cards. */
export default function FloorBoard() {
  const stage = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: stage, offset: ['start end', 'start 35%'] });
  const rotateX = useTransform(scrollYProgress, [0, 1], [12, 0]);
  const scale = useTransform(scrollYProgress, [0, 1], [0.96, 1]);

  return (
    <section id="floor" className="pb-[150px] pt-[130px] max-[640px]:pb-24 max-[640px]:pt-[88px]">
      <div className={cx(WRAP, 'flex flex-col gap-16')}>
        <Reveal>
          <SectionHead
            eyebrow="The floor board"
            title="The screen you run service on,"
            dim="with a second pair of eyes."
            lead="Same live tiles, chips and alerts your hosts already use, now with Restro AI watching turns, cleaning and arrivals."
          />
        </Reveal>

        <div ref={stage} className="relative perspective-[1800px]">
          <m.div
            className="relative origin-top overflow-hidden rounded-2xl border border-rs-border bg-rs-bg shadow-[0_60px_120px_-40px_rgba(0,0,0,.35),0_0_0_1px_rgba(0,0,0,.02)]"
            style={{ rotateX, scale }}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rs-border px-7 py-[18px] max-[640px]:px-4">
              <div className="mr-auto">
                <div className="text-xl font-semibold">Live floor board</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-rs-mfg">
                  <span className="size-1.5 rounded-full bg-[#22c55e]" />
                  Dinner · updated just now
                </div>
              </div>
              <button
                className={cx(btn('outline'), 'max-[640px]:hidden')}
                type="button"
                tabIndex={-1}
              >
                <Icon name="users" />
                Assign captains
              </button>
              <button className={btn('primary')} type="button" tabIndex={-1}>
                <Icon name="plus" />
                Seat walk-in
              </button>
            </div>
            <div className="flex gap-5 overflow-x-auto border-b border-rs-border px-7 max-[640px]:px-4">
              {(
                [
                  ['All', 12, true],
                  ['Main hall', 8, false],
                  ['Terrace', 4, false],
                ] as const
              ).map(([name, n, on]) => (
                <span
                  key={name}
                  className={cx(
                    'inline-flex h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-1 text-sm',
                    on ? 'border-rs-fg font-semibold text-rs-fg' : 'border-transparent text-rs-mfg',
                  )}
                >
                  {name} <span className="text-xs text-rs-n4">{n}</span>
                </span>
              ))}
            </div>
            <div className="flex gap-2 overflow-x-auto px-7 py-3 max-[640px]:px-4">
              <Chip on count={12}>
                All
              </Chip>
              {BOARD_CHIPS.map((c) => (
                <Chip key={c.label} color={c.color} count={c.count}>
                  {c.label}
                </Chip>
              ))}
            </div>
            <div className="flex flex-wrap">
              <div className="flex min-w-0 flex-[999_1_520px] flex-wrap content-start gap-3.5 px-7 pb-7 pt-3 max-[640px]:grid max-[640px]:grid-cols-[repeat(2,minmax(0,1fr))] max-[640px]:gap-x-3max-[640px]:px-4 max-[640px]:pb-5">
                {BOARD.map((t, i) => (
                  // The last row (two tiles in the 2-column mobile grid) is hidden on phones only.
                  <div
                    key={t.no}
                    className={cx('contents', i >= BOARD.length - 2 && 'max-[640px]:hidden')}
                  >
                    <BoardTileView t={t} />
                  </div>
                ))}
              </div>
              <aside className="flex max-w-[330px] flex-[1_1_280px] flex-col gap-3 border-l border-rs-border p-5 max-[900px]:hidden">
                <m.div
                  className="relative rounded-xl p-px"
                  style={{ backgroundImage: BG.aiBorder, backgroundSize: '300% 300%' }}
                  animate={{ backgroundPosition: ['0% 50%', '100% 50%', '0% 50%'] }}
                  transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
                >
                  <div className="rounded-[11px] bg-rs-card p-3.5">
                    <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
                      <Spark size={22} radius={6} iconSize={12} />
                      Restro suggests
                    </div>
                    <div className="text-sm leading-normal">
                      Seat <b>Sharma ×4</b> at <b>T7</b> after cleaning. It&apos;s a window table in
                      their usual section, and a 92% match.
                    </div>
                  </div>
                </m.div>
                <div className="mt-1.5 text-sm font-semibold">Needs attention (2)</div>
                {(
                  [
                    [
                      'clock',
                      'bg-[#fef3c7] text-[#b45309]',
                      'T4 seated 1:38',
                      'Past the turn target',
                    ],
                    [
                      'calendar',
                      'bg-[#dbeafe] text-[#1d4ed8]',
                      'Mehta ×6',
                      'T11 · arriving in 9 min',
                    ],
                  ] as const
                ).map(([icon, tone, title, sub]) => (
                  <div
                    key={title}
                    className="flex items-start gap-2.5 rounded-[10px] border border-rs-border bg-rs-card p-3"
                  >
                    <span
                      className={cx('grid size-8 flex-none place-items-center rounded-lg', tone)}
                    >
                      <Icon name={icon} />
                    </span>
                    <div>
                      <div className="text-sm font-semibold">{title}</div>
                      <div className="text-xs text-rs-mfg">{sub}</div>
                    </div>
                  </div>
                ))}
              </aside>
            </div>
          </m.div>

          <FloatCard className="-left-10 top-[120px] w-[250px] max-[1100px]:hidden" delay={0}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-rs-od-mfg">Menu scan · page 2 of 4</span>
              <Spark size={22} radius={6} icon="camera" iconSize={12} />
            </div>
            <div className="mt-1.5 text-[13.5px] font-semibold">38 dishes found</div>
            <div className="mt-0.5 text-xs text-rs-od-mfg">
              Paneer Tikka · Half ₹220 · Full ₹380
            </div>
            <div
              aria-hidden="true"
              className="mt-2.5 h-1 overflow-hidden rounded-sm bg-[color-mix(in_srgb,var(--rs-c2)_14%,transparent)]"
            >
              <m.i
                className="block h-full rounded-sm bg-rs-c4"
                initial={{ width: '30%' }}
                animate={{ width: ['30%', '82%'] }}
                transition={{
                  duration: 4,
                  repeat: Infinity,
                  repeatType: 'reverse',
                  ease: 'easeInOut',
                }}
              />
            </div>
          </FloatCard>
          <FloatCard
            className="-right-11 top-[60px] flex w-[260px] gap-2.5 max-[1100px]:right-2"
            delay={1}
          >
            <span className="grid size-7 flex-none place-items-center rounded-lg bg-[rgba(248,113,113,.2)] text-[#fca5a5]">
              <Icon name="alert" size={14} />
            </span>
            <div>
              <div className="text-[13px] font-semibold">Peanut allergy · T9</div>
              <div className="mt-0.5 text-xs text-rs-od-mfg">Satay contains peanut.</div>
            </div>
          </FloatCard>
          <FloatCard
            className="-bottom-[30px] -right-[30px] flex w-[270px] items-center gap-3 max-[1100px]:right-2"
            delay={2}
          >
            <svg viewBox="0 0 80 32" className="h-8 w-20 flex-none" aria-hidden="true">
              <m.path
                d="M2 26 L14 22 L26 24 L38 16 L50 18 L62 9 L78 4"
                fill="none"
                stroke="#f59e0b"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={{ pathLength: 0 }}
                whileInView={{ pathLength: 1 }}
                viewport={{ once: true }}
                transition={{ duration: 1.4, ease: EASE_OUT }}
              />
              <circle cx="78" cy="4" r="3" fill="#f59e0b" />
            </svg>
            <div>
              <div className="text-[11px] text-rs-od-mfg">Vendor price forecast</div>
              <div className="mt-0.5 text-[13.5px] font-semibold">Paneer likely ↑ next week</div>
            </div>
          </FloatCard>
        </div>
      </div>
    </section>
  );
}
