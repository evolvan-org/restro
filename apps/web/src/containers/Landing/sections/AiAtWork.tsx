'use client';

import * as m from 'motion/react-m';
import type { ReactNode } from 'react';

import Icon from '../Icon';
import { loop, Reveal } from '../motion';
import { BG, DARK_CARD } from '../tokens';
import { btn, CARD_SHADOW, cx, Pill, SectionHead, Spark, WRAP } from '../ui';

/** One pass of the menu scan; every scan animation shares this 10 s cycle. */
const SCAN_S = 10;

type Mark = 'veg' | 'nonveg' | 'egg';

function FoodMark({ kind }: { kind: Mark }) {
  const box = (stroke: string) => (
    <rect x="1" y="1" width="14" height="14" rx="2" fill="none" stroke={stroke} strokeWidth="1.6" />
  );
  if (kind === 'nonveg') {
    return (
      <svg className="block size-4" viewBox="0 0 16 16" role="img" aria-label="Non-veg">
        {box('#9a3412')}
        <path d="M8 4.2 12 11.4H4Z" fill="#9a3412" />
      </svg>
    );
  }
  if (kind === 'egg') {
    return (
      <svg className="block size-4" viewBox="0 0 16 16" role="img" aria-label="Egg">
        {box('#b45309')}
        <circle cx="8" cy="8" r="3.2" fill="none" stroke="#b45309" strokeWidth="2" />
      </svg>
    );
  }
  return (
    <svg className="block size-4" viewBox="0 0 16 16" role="img" aria-label="Veg">
      {box('#15803d')}
      <circle cx="8" cy="8" r="3.6" fill="#15803d" />
    </svg>
  );
}

const PAPER: readonly ({ cat: string } | { name: string; price: string })[] = [
  { cat: 'Tandoor se' },
  { name: 'पनीर टिक्का', price: '220 / 380' },
  { name: 'Murgh Malai Tikka', price: '340 / 560' },
  { cat: 'Ghar ka khana' },
  { name: 'दाल मखनी', price: '260' },
  { name: 'Anda Bhurji', price: '180' },
  { name: 'Jeera Alo', price: '160' },
];

const EXTRACTED: readonly {
  mark: Mark;
  name: string;
  orig: string;
  price: string;
  conf: string;
  check?: boolean;
}[] = [
  {
    mark: 'veg',
    name: 'Paneer Tikka',
    orig: 'पनीर टिक्का',
    price: 'Half ₹220 · Full ₹380',
    conf: '96%',
  },
  {
    mark: 'nonveg',
    name: 'Murgh Malai Tikka',
    orig: 'Tandoor se',
    price: 'Half ₹340 · Full ₹560',
    conf: '94%',
  },
  { mark: 'veg', name: 'Dal Makhani', orig: 'दाल मखनी', price: '₹260', conf: '98%' },
  { mark: 'egg', name: 'Egg Bhurji', orig: 'Anda Bhurji', price: '₹180', conf: '91%' },
  {
    mark: 'veg',
    name: 'Jeera Aloo',
    orig: 'Read as “Jeera Alo”',
    price: '₹160',
    conf: '72% · Check',
    check: true,
  },
];

function BxHead({
  icon,
  tag,
  title,
  dark,
  children,
}: {
  icon: 'camera' | 'search' | 'trash';
  tag: string;
  title: ReactNode;
  dark?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 px-[30px] pt-[30px] max-[640px]:px-[22px]">
      <span className="inline-flex items-center gap-2.5 text-[13px] font-semibold text-rs-mfg">
        <Spark
          size={24}
          radius={7}
          icon={icon}
          className={dark ? 'bg-rs-c3d text-rs-c3dfg' : undefined}
        />
        {tag}
      </span>
      <h3 className="m-0 text-[clamp(24px,2.4vw,32px)] font-bold leading-[1.1] tracking-[-.035em]">
        {title}
      </h3>
      <p className="m-0 max-w-[620px] text-[15.5px] leading-[1.55] text-rs-mfg">{children}</p>
    </div>
  );
}

const BX = cx(
  'relative flex flex-col overflow-hidden rounded-[22px] border border-rs-border bg-rs-card',
  CARD_SHADOW,
);

/** Paper menu with a scan beam and each line lighting up as it is read. */
function PaperMenu() {
  let line = 0;
  return (
    <div
      role="img"
      aria-label="A paper menu being scanned line by line"
      className="relative -rotate-[1.5deg] overflow-hidden rounded-[10px] bg-[#fbf7ee] px-[26px] pb-[30px] pt-[26px] font-rs-paper text-[#2a241c] shadow-[0_30px_50px_-28px_rgba(0,0,0,.45),0_0_0_1px_rgba(0,0,0,.06)] max-[900px]:rotate-0"
    >
      <m.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-[1] h-[70px] motion-reduce:hidden"
        style={{ background: BG.scanBeam }}
        animate={{ y: [-70, 520, 520, 520], opacity: [1, 1, 0, 0] }}
        transition={loop(SCAN_S, { times: [0, 0.55, 0.56, 1] })}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: BG.paperSheen }}
      />
      <h4 className="m-0 text-center text-[22px] font-bold tracking-[.12em]">SAFFRON COURT</h4>
      <p className="m-0 mt-0.5 text-center text-xs italic text-[#7a6f60]">
        Since 1998 · Taste of the North
      </p>
      {PAPER.map((row) => {
        if ('cat' in row) {
          return (
            <p
              key={row.cat}
              className="mb-1 mt-4 text-center text-[11px] uppercase tracking-[.24em] text-[#7a6f60]"
            >
              {row.cat}
            </p>
          );
        }
        const delay = 0.8 + line++;
        return (
          <m.div
            key={row.name}
            className="-mx-2 flex justify-between gap-3 rounded-md px-2 py-[5px] text-[15px]"
            animate={{
              backgroundColor: [
                'rgba(250,204,21,0)',
                'rgba(250,204,21,.35)',
                'rgba(250,204,21,.35)',
                'rgba(250,204,21,0)',
                'rgba(250,204,21,0)',
              ],
              boxShadow: [
                '0 0 0 1px rgba(202,138,4,0)',
                '0 0 0 1px rgba(202,138,4,.5)',
                '0 0 0 1px rgba(202,138,4,.5)',
                '0 0 0 1px rgba(202,138,4,0)',
                '0 0 0 1px rgba(202,138,4,0)',
              ],
            }}
            transition={loop(SCAN_S, { times: [0, 0.02, 0.06, 0.14, 1], delay })}
          >
            <span>{row.name}</span>
            <span className="whitespace-nowrap tabular-nums">{row.price}</span>
          </m.div>
        );
      })}
    </div>
  );
}

/** Extracted dishes appearing row by row, in step with the scan. */
function Extracted() {
  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-3 text-[13px] text-rs-mfg">
        <span>
          <b className="font-semibold text-rs-fg">Page 2 of 4</b> · 38 dishes found
        </span>
        <span>Rows appear as it reads</span>
      </div>
      <div aria-hidden="true" className="mb-2 h-1 overflow-hidden rounded-sm bg-rs-n1">
        <m.i
          className="block h-full rounded-sm bg-rs-primary"
          animate={{ width: ['4%', '100%', '100%'] }}
          transition={loop(SCAN_S, { times: [0, 0.55, 1] })}
        />
      </div>
      {EXTRACTED.map((x, i) => {
        const at = 0.08 + i * 0.1;
        return (
          <m.div
            key={x.name}
            className="grid grid-cols-[16px_minmax(0,1fr)_auto_auto] items-center gap-3.5 border-t border-rs-border py-3 text-sm max-[640px]:grid-cols-[16px_minmax(0,1fr)_auto]"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: [0, 0, 1, 1, 0], y: [8, 8, 0, 0, 0] }}
            transition={loop(SCAN_S, { times: [0, at, at + 0.03, 0.94, 1], ease: 'easeOut' })}
          >
            <FoodMark kind={x.mark} />
            <div>
              <b className="block font-semibold">{x.name}</b>
              <span className="mt-0.5 block font-rs-deva text-xs text-rs-mfg">{x.orig}</span>
            </div>
            <span className="whitespace-nowrap text-[13px] tabular-nums text-rs-mfg max-[640px]:hidden">
              {x.price}
            </span>
            <Pill tone={x.check ? 'amber' : 'green'}>
              <Icon name={x.check ? 'alert' : 'check'} size={12} />
              {x.conf}
            </Pill>
          </m.div>
        );
      })}
    </div>
  );
}

function ChainStep({ n, title, sub }: { n: number; title: string; sub: string }) {
  return (
    <div className="flex items-center gap-3 text-[13.5px]">
      <b className="grid size-[26px] flex-none place-items-center rounded-full bg-rs-primary text-xs font-bold text-rs-pfg">
        {n}
      </b>
      <div>
        <strong className="block font-semibold">{title}</strong>
        <span className="text-rs-mfg">{sub}</span>
      </div>
    </div>
  );
}

const EVIDENCE: readonly { n: string; ok?: boolean; body: ReactNode; link: string }[] = [
  {
    n: '1',
    body: (
      <>
        6.0 opening + 26.0 received − 0.4 waste − 7.0 closing ={' '}
        <strong className="font-semibold text-rs-od-fg">24.6 kg used</strong>
      </>
    ),
    link: 'Count sheet',
  },
  {
    n: '2',
    body: (
      <>
        Sales justify only <strong className="font-semibold text-rs-od-fg">21.4 kg</strong>
      </>
    ),
    link: 'Bills × recipes',
  },
  {
    n: '3',
    ok: true,
    body: (
      <>
        Receipts match purchase orders.{' '}
        <strong className="font-semibold text-rs-od-fg">Not the supplier.</strong>
      </>
    ),
    link: 'Ruled out',
  },
  {
    n: '4',
    body: (
      <>
        <strong className="font-semibold text-rs-od-fg">6 voids after cooking started</strong>, one
        captain, Tue and Fri evening
      </>
    ),
    link: 'KOT #1187 +5',
  },
];

const WASTE_ROWS = [
  ['Onion peel · 0.8 kg', 'blue', 'In buffer'],
  ['Rice · 2.5 kg', 'slate', 'Logged'],
  ['Butter chicken gravy · 1.2 kg', 'amber', 'Needs review'],
] as const;

/** Restro AI at work: menu from a photo (REST-89), Loss Detective (REST-94), waste log (REST-102). */
export default function AiAtWork() {
  return (
    <section
      id="ai-live"
      className="border-t border-rs-border pb-[140px] pt-[130px] max-[640px]:pb-24 max-[640px]:pt-[88px]"
    >
      <div className={cx(WRAP, 'flex flex-col gap-14')}>
        <Reveal>
          <SectionHead
            eyebrow="Restro AI, at work"
            title="The jobs nobody wants."
            dim="Drafted by AI, decided by you."
            lead="Typing in a menu, chasing missing stock and writing up waste. Restro does the legwork from your photos and records, and nothing changes until you approve it."
          />
        </Reveal>

        <div className="grid grid-cols-12 gap-5">
          {/* ---- Menu from a photo ---- */}
          <Reveal as="article" className={cx(BX, 'col-span-12')}>
            <BxHead
              icon="camera"
              tag="Menu from a photo"
              title={
                <>
                  Photograph your menu.
                  <br />
                  Watch your restaurant build itself.
                </>
              }
            >
              Dishes, prices, veg markers and Half/Full portions are read straight off the page, in
              English, Hindi or both. Recipes and food cost are drafted next, and a supplier invoice
              swaps estimates for real costs. Set up in about 3 minutes.
            </BxHead>
            <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-center gap-11 px-[30px] pb-8 pt-9 max-[900px]:grid-cols-1 max-[900px]:gap-7 max-[640px]:px-[22px]">
              <PaperMenu />
              <Extracted />
            </div>
            <div className="flex flex-wrap items-center gap-x-[18px] gap-y-3 border-t border-rs-border bg-rs-muted px-[30px] py-5 max-[640px]:px-[22px] max-[640px]:py-[18px]">
              <ChainStep n={1} title="Menu read" sub="38 dishes from 4 pages" />
              <Icon name="arrowRight" className="text-rs-n4 max-[640px]:hidden" />
              <ChainStep n={2} title="Recipes drafted" sub="Food cost estimated per dish" />
              <Icon name="arrowRight" className="text-rs-n4 max-[640px]:hidden" />
              <ChainStep n={3} title="Invoice scanned" sub="Paneer Tikka food cost 31% → 36%" />
              <span className="ml-auto text-[13px] text-rs-mfg max-[640px]:ml-0">
                You review every row before it goes live
              </span>
            </div>
          </Reveal>

          {/* ---- Loss Detective ---- */}
          <Reveal
            as="article"
            className={cx(
              BX,
              'col-span-6 border-rs-c1 bg-rs-c1 text-rs-c2 max-[900px]:col-span-12',
            )}
          >
            <div style={DARK_CARD} className="flex flex-1 flex-col">
              <BxHead
                dark
                icon="search"
                tag="AI Loss Detective"
                title={
                  <>
                    Stock gone missing?
                    <br />
                    Get the case file.
                  </>
                }
              >
                Restro compares what your recipes say you used with what is on the shelf, then lines
                up voids, bills, receipts and shifts into evidence you can check record by record.
              </BxHead>
              <div className="flex flex-1 flex-col gap-[18px] px-[30px] pb-[30px] pt-[26px] max-[640px]:px-[22px]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rs-mfg">
                  <Pill tone="amber">Case LD-0142 · Open</Pill>
                  <span>Count window 18–25 Nov · Owner and manager only</span>
                </div>
                <div className="flex items-center gap-[18px] max-[640px]:flex-wrap max-[640px]:gap-2.5">
                  <div className="flex-none text-[clamp(44px,5vw,64px)] font-extrabold leading-[.9] tracking-[-.05em] tabular-nums">
                    3.2 kg
                  </div>
                  <div>
                    <b className="block text-[17px] font-semibold">Paneer short this week</b>
                    <span className="mt-1 block text-[13px] text-rs-mfg">
                      High confidence · ≈ ₹4,800 a month
                    </span>
                  </div>
                </div>
                <p className="m-0 flex items-start gap-3 rounded-[14px] border border-rs-border bg-rs-card p-4 text-[14.5px] leading-[1.55] text-rs-od-soft">
                  <Spark size={24} radius={7} iconSize={12} className="bg-rs-c3d text-rs-c3dfg" />
                  <span>
                    71% of the gap lines up with Tuesday and Friday evening shifts, where 6 paneer
                    items were voided after cooking started, all with the same reason. For your
                    review.
                  </span>
                </p>
                <ol className="m-0 flex list-none flex-col p-0">
                  {EVIDENCE.map((e) => (
                    <li
                      key={e.n}
                      className="grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-3 border-t border-rs-border py-[11px] text-[13.5px] leading-[1.45] text-rs-od-soft max-[640px]:grid-cols-[24px_minmax(0,1fr)]"
                    >
                      <b
                        className={cx(
                          'grid size-[22px] place-items-center rounded-full text-[11px] font-bold',
                          e.ok ? 'bg-[rgba(74,222,128,.2)] text-[#86efac]' : 'bg-rs-n1',
                        )}
                      >
                        {e.ok ? <Icon name="check" size={12} /> : e.n}
                      </b>
                      <span>{e.body}</span>
                      <a
                        href="#ai-live"
                        className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full border border-rs-border px-2.5 text-xs text-rs-od-soft transition-colors hover:bg-rs-n1 max-[640px]:col-start-2 max-[640px]:justify-self-start"
                      >
                        {e.link}
                      </a>
                    </li>
                  ))}
                </ol>
                <p className="m-0 mt-auto flex items-center gap-2 text-xs text-rs-mfg">
                  <Icon name="shield" size={13} />
                  Figures computed from your records · Narrative written by AI
                </p>
              </div>
            </div>
          </Reveal>

          {/* ---- Waste log ---- */}
          <Reveal as="article" className={cx(BX, 'col-span-6 max-[900px]:col-span-12')}>
            <BxHead
              icon="trash"
              tag="Waste log"
              title={
                <>
                  One photo.
                  <br />
                  Stock updates itself.
                </>
              }
            >
              Kitchen and bar staff log waste in a few taps. Stock comes off first in, first out,
              normal prep loss stays inside the recipe buffer, and anything over your limit reaches
              the manager with its photo.
            </BxHead>
            <div className="grid grid-cols-[minmax(0,230px)_minmax(0,1fr)] items-start gap-7 px-[30px] pb-[30px] pt-7 max-[640px]:grid-cols-1 max-[640px]:px-[22px]">
              <div className="flex flex-col gap-2.5 rounded-[28px] border border-rs-border bg-rs-bg px-3.5 py-4 shadow-[0_30px_50px_-30px_rgba(0,0,0,.35)] max-[640px]:max-w-[280px]">
                <div className="flex items-center justify-between text-sm">
                  <b>Log waste</b>
                  <span className="text-[11px] text-rs-mfg">Kitchen</span>
                </div>
                <div
                  role="img"
                  aria-label="Photo of the wasted dish"
                  className="relative h-[110px] overflow-hidden rounded-xl"
                  style={{ background: BG.dishPhoto }}
                >
                  <span className="absolute right-2 top-2 grid size-7 place-items-center rounded-full bg-black/50 text-white">
                    <Icon name="camera" size={14} />
                  </span>
                  <Pill tone="green" className="absolute bottom-2 left-2">
                    <Icon name="check" size={12} />
                    Photo added
                  </Pill>
                </div>
                {(
                  [
                    ['Item', 'Butter chicken gravy'],
                    ['Quantity', '1.2 kg'],
                  ] as const
                ).map(([k, v]) => (
                  <div
                    key={k}
                    className="flex flex-col gap-0.5 rounded-lg border border-rs-border px-2.5 py-2 text-[13px]"
                  >
                    <span className="text-[11px] text-rs-mfg">{k}</span>
                    <b>{v}</b>
                  </div>
                ))}
                <div className="flex flex-wrap gap-1.5">
                  {['Overcooked / burnt', 'Spill', 'Expired'].map((c, i) => (
                    <span
                      key={c}
                      className={cx(
                        'inline-flex h-[26px] items-center rounded-full border px-2.5 text-[11.5px] font-medium',
                        i === 0
                          ? 'border-rs-primary bg-rs-primary text-rs-pfg'
                          : 'border-rs-border',
                      )}
                    >
                      {c}
                    </span>
                  ))}
                </div>
                <div className="flex items-start gap-2 rounded-lg bg-[#fef3c7] px-2.5 py-2 text-xs leading-[1.4] text-[#92400e]">
                  <Icon name="alert" size={14} className="mt-px" />
                  <span>≈ ₹540, over the ₹500 single-entry limit</span>
                </div>
                <button className={cx(btn('primary'), 'h-10 w-full')} type="button" tabIndex={-1}>
                  Log waste
                </button>
              </div>
              <div className="flex flex-col gap-[18px]">
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[13px] text-rs-mfg">
                    <span>Today&apos;s waste beyond buffer</span>
                    <b className="text-[22px] font-bold tracking-[-.02em] text-rs-fg tabular-nums">
                      1.6%{' '}
                      <span className="text-[13px] font-medium tracking-normal text-rs-mfg">
                        of 2.0% limit
                      </span>
                    </b>
                  </div>
                  <div className="h-2 overflow-hidden rounded bg-rs-n1">
                    <m.i
                      className="block h-full origin-left rounded bg-[#f59e0b]"
                      style={{ width: '80%' }}
                      initial={{ scaleX: 0 }}
                      whileInView={{ scaleX: 1 }}
                      viewport={{ once: true }}
                      transition={{ duration: 1.4, delay: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
                    />
                  </div>
                </div>
                <div>
                  {WASTE_ROWS.map(([label, tone, tag]) => (
                    <div
                      key={label}
                      className="flex items-center gap-3 border-t border-rs-border py-[11px] text-sm"
                    >
                      <span className="flex-1">{label}</span>
                      <Pill tone={tone}>{tag}</Pill>
                    </div>
                  ))}
                </div>
                <m.div
                  role="status"
                  className="flex items-center gap-2.5 rounded-xl bg-rs-c1 px-3.5 py-3 text-[13px] text-rs-c2 shadow-[0_20px_40px_-20px_rgba(0,0,0,.5)]"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: [0, 0, 1, 1, 0], y: [10, 10, 0, 0, -4] }}
                  transition={loop(7, {
                    times: [0, 0.12, 0.18, 0.88, 1],
                    ease: [0.2, 0.8, 0.2, 1],
                  })}
                >
                  <span className="grid size-7 flex-none place-items-center rounded-lg bg-[rgba(251,191,36,.2)] text-[#fcd34d]">
                    <Icon name="bell" size={14} />
                  </span>
                  <div>
                    <b className="font-semibold">Needs review</b>
                    <div className="mt-0.5 text-xs text-rs-od-mfg">
                      Sent to manager and owner with the photo
                    </div>
                  </div>
                </m.div>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
