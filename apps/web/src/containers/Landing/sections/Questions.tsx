'use client';

import * as m from 'motion/react-m';
import type { ReactNode } from 'react';

import { MARGINS, QUESTIONS, ROSTER, VENDORS, WEEK } from '../content';
import { Reveal } from '../motion';
import { DARK_CARD, EASE_OUT } from '../tokens';
import { Avatar, CARD_SHADOW, cx, Eyebrow, H2, LEAD, Pill, Spark, WRAP } from '../ui';

const ROW = 'flex items-center gap-3 border-t border-rs-border py-[11px] text-sm';

/** Answer card: the question as a chat bubble, then the answer, then the features behind it. */
function Answer({
  id,
  question,
  dark,
  footer,
  children,
}: {
  id: string;
  question: string;
  dark?: boolean;
  footer: string;
  children: ReactNode;
}) {
  return (
    <Reveal
      as="article"
      id={id}
      className={cx(
        'flex scroll-mt-6 flex-col gap-[18px] rounded-[22px] border p-7 transition-[translate,box-shadow] duration-[350ms] ease-[cubic-bezier(.2,.8,.2,1)] hover:-translate-y-1 hover:shadow-[0_40px_70px_-40px_rgba(0,0,0,.35)] max-[640px]:p-[22px]',
        CARD_SHADOW,
        dark ? 'border-rs-c1 bg-rs-c1 text-rs-c2' : 'border-rs-border bg-rs-card',
      )}
    >
      <div style={dark ? DARK_CARD : undefined} className="flex flex-col gap-[18px]">
        <span
          className={cx(
            'inline-block self-end rounded-[16px_16px_4px_16px] px-4 py-3 text-[clamp(17px,1.6vw,21px)] font-semibold leading-tight tracking-[-.02em] max-[380px]:text-base',
            dark ? 'bg-rs-c3d text-rs-c3dfg' : 'bg-rs-primary text-rs-pfg',
          )}
        >
          {question}
        </span>
        {children}
        <p className="m-0 text-[14.5px] leading-[1.55] text-rs-mfg">{footer}</p>
      </div>
    </Reveal>
  );
}

/** A meter bar that fills from the left when it scrolls into view. */
function Meter({ width, color }: { width: string; color: string }) {
  return (
    <span className="h-1.5 flex-1 overflow-hidden rounded-[3px] bg-rs-n1">
      <m.i
        className="block h-full origin-left rounded-[3px]"
        style={{ width, background: color }}
        initial={{ scaleX: 0 }}
        whileInView={{ scaleX: 1 }}
        viewport={{ once: true }}
        transition={{ duration: 1.4, delay: 0.3, ease: EASE_OUT }}
      />
    </span>
  );
}

/** "Five questions. Asked every week." — sticky question list beside answer cards. */
export default function Questions() {
  return (
    <section
      id="ai"
      className="border-y border-rs-border bg-rs-muted py-[130px] max-[640px]:py-[88px]"
    >
      <div
        className={cx(
          WRAP,
          'grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-16 max-[900px]:grid-cols-1 max-[900px]:gap-8',
        )}
      >
        <div className="sticky top-10 self-start max-[900px]:static">
          <Reveal className="flex flex-col gap-7">
            <Eyebrow>Restro AI</Eyebrow>
            <h2 className={H2}>
              Five questions.
              <br />
              <span className="text-rs-n4">Asked every week.</span>
            </h2>
            <p className={cx(LEAD, 'text-base')}>
              The answers come from your own sales, stock, recipes and staff, and each one comes
              with a next step.
            </p>
            <div className="flex flex-col">
              {QUESTIONS.map((q, n) => (
                <a
                  key={q}
                  href={`#q${n + 1}`}
                  className="flex items-baseline gap-4 border-t border-rs-border py-4 text-rs-mfg transition-[padding,color] duration-200 hover:pl-2 hover:text-rs-fg"
                >
                  <b className="w-[22px] text-xs font-semibold tabular-nums text-rs-n4">0{n + 1}</b>
                  <span className="text-[19px] font-semibold tracking-[-.02em]">{q}</span>
                </a>
              ))}
            </div>
          </Reveal>
        </div>

        <div className="flex flex-col gap-5">
          <Answer
            id="q1"
            question="What should we prep for Saturday?"
            footer="Demand forecasting · Demand-based reordering · Spoilage-risk prediction"
          >
            <div className="flex h-[120px] items-end gap-2.5" aria-hidden="true">
              {WEEK.map((d, i) => (
                <div
                  key={d.d}
                  className="flex h-full flex-1 flex-col items-center justify-end gap-1.5 text-[11px] text-rs-mfg"
                >
                  <m.i
                    className={cx(
                      'block w-full origin-bottom rounded-[6px_6px_3px_3px]',
                      d.hi ? 'bg-rs-primary' : 'bg-rs-n1',
                    )}
                    style={{ height: d.h }}
                    initial={{ scaleY: 0 }}
                    whileInView={{ scaleY: 1 }}
                    viewport={{ once: true }}
                    transition={{ duration: 1.2, delay: i * 0.08, ease: EASE_OUT }}
                  />
                  {d.d}
                </div>
              ))}
            </div>
            <div>
              {(
                [
                  ['slate', 'Prep', 'Dal makhani base · 14 L', '+3 L'],
                  ['blue', 'Order', 'Tomatoes · 18 kg', 'Fresh Farms'],
                  ['red', 'Use first', 'Cream · 2 L expiring Sunday', 'Spoilage risk'],
                ] as const
              ).map(([tone, tag, text, note]) => (
                <div key={tag} className={ROW}>
                  <Pill tone={tone}>{tag}</Pill>
                  <span className="flex-1">{text}</span>
                  <span className="text-rs-mfg">{note}</span>
                </div>
              ))}
            </div>
          </Answer>

          <Answer
            id="q2"
            question="Where should we buy paneer this month?"
            footer="Vendor-price forecasting · Smart vendor recommendation"
          >
            <div>
              {VENDORS.map((v) => (
                <div key={v.n} className={ROW}>
                  <span className="w-[120px] flex-none font-medium">{v.n}</span>
                  <Meter width={v.w} color={v.c} />
                  <span className="w-[70px] flex-none text-right tabular-nums">{v.rate}</span>
                  <Pill
                    tone={v.tone}
                    className="w-[104px] flex-none justify-center max-[640px]:hidden"
                  >
                    {v.tag}
                  </Pill>
                </div>
              ))}
            </div>
          </Answer>

          <Answer
            id="q3"
            dark
            question="Why is food cost up this week?"
            footer="Profitability & food-cost alerts · Natural-language reports"
          >
            <div className="flex items-start gap-3 text-[15px] leading-[1.55]">
              <Spark iconSize={14} className="bg-rs-c3d text-rs-c3dfg" />
              <p className="m-0 text-rs-od-soft">
                Three dishes passed your <b className="text-rs-od-fg">30% target</b>. All three use
                paneer, which went up at your main vendor on Tuesday.
              </p>
            </div>
            <div>
              {MARGINS.map((mg) => (
                <div key={mg.dish} className={ROW}>
                  <span className="w-[130px] flex-none text-rs-od-soft">{mg.dish}</span>
                  <Meter width={mg.w} color={mg.c} />
                  <span className="w-11 flex-none text-right font-semibold tabular-nums">
                    {mg.fc}
                  </span>
                </div>
              ))}
            </div>
          </Answer>

          <Answer
            id="q4"
            question="Which dishes should we push or drop?"
            footer="Menu engineering insights · Waste-pattern prediction"
          >
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  ['Stars', 'Butter chicken', 'bg-[#f0fdf4] text-[#15803d]'],
                  ['Puzzles', 'Lamb shank', 'bg-[#eff6ff] text-[#1d4ed8]'],
                  ['Plowhorses', 'Dal makhani', 'bg-[#fef3c7] text-[#92400e]'],
                  ['Dogs', 'Veg au gratin', 'bg-[#f1f5f9] text-[#334155]'],
                ] as const
              ).map(([k, dish, tone]) => (
                <div
                  key={k}
                  className={cx('min-h-[58px] rounded-lg p-2.5 text-xs leading-[1.35]', tone)}
                >
                  <b>{k}</b>
                  <br />
                  {dish}
                </div>
              ))}
            </div>
            <div className={ROW}>
              <Pill tone="amber">Waste</Pill>
              <span className="flex-1">Rice logged as waste 4 Mondays running</span>
            </div>
          </Answer>

          <Answer
            id="q5"
            question="Who should work Friday dinner?"
            footer="AI shift scheduling · Staff-performance insights"
          >
            <div>
              {ROSTER.map((r) => (
                <div key={r.ini} className={ROW}>
                  <Avatar ini={r.ini} size={28} />
                  <span className="flex-1">
                    <b className="font-semibold">{r.n}</b>{' '}
                    <span className="text-rs-mfg">· {r.role}</span>
                  </span>
                  <span className="text-[13px] text-rs-mfg max-[640px]:hidden">{r.sec}</span>
                  <Pill tone="slate">{r.t}</Pill>
                </div>
              ))}
            </div>
          </Answer>
        </div>
      </div>
    </section>
  );
}
