'use client';

import type { TabsCard as TabsCardData } from '@rms/api-contract';
import { type KeyboardEvent, type ReactElement, useId, useState } from 'react';

import Bars from './Bars';

export default function TabsCard({ card }: { card: TabsCardData }): ReactElement | null {
  const [index, setIndex] = useState(0);
  const id = useId();
  const tab = card.tabs[index];
  if (!tab) return null;
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const next =
      (index + (event.key === 'ArrowRight' ? 1 : -1) + card.tabs.length) % card.tabs.length;
    setIndex(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };
  return (
    <>
      <div
        role="tablist"
        aria-label={card.title}
        onKeyDown={onKey}
        className="flex flex-wrap gap-1 rounded-[9px] bg-[#FBF6EE] p-[3px]"
      >
        {card.tabs.map((t, i) => (
          <button
            key={t.label}
            id={`${id}-tab-${i}`}
            type="button"
            role="tab"
            aria-selected={i === index}
            aria-controls={`${id}-panel`}
            tabIndex={i === index ? 0 : -1}
            onClick={() => setIndex(i)}
            className={
              i === index
                ? 'h-[30px] flex-auto rounded-[7px] bg-white px-2.5 text-xs font-semibold text-[#1C1410] shadow-[0_1px_3px_rgba(28,20,16,.14)] max-lg:h-11'
                : 'h-[30px] flex-auto rounded-[7px] px-2.5 text-xs font-semibold text-[#6B5D52] max-lg:h-11'
            }
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${index}`}>
        <p className="mt-2.5 mb-2 text-xs text-[#6B5D52]">{tab.hint}</p>
        <Bars
          key={index}
          bars={tab.bars}
          unit={tab.unit}
          highlightTop={1}
          label={`${card.title}, ${tab.label}`}
          wideLabels
        />
        {tab.note && (
          <p className="mt-3 rounded-lg border border-dashed border-[rgba(28,20,16,.11)] px-2.5 py-2 text-xs text-[#6B5D52]">
            {tab.note}
          </p>
        )}
      </div>
    </>
  );
}
