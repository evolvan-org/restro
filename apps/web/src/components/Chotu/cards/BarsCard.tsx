import type { BarsCard as BarsCardData } from '@rms/api-contract';
import type { ReactElement } from 'react';

import Bars from './Bars';

export default function BarsCard({ card }: { card: BarsCardData }): ReactElement {
  return (
    <>
      {card.insight && (
        <p className="mb-3 font-[Georgia,serif] text-base leading-snug">{card.insight}</p>
      )}
      <Bars bars={card.bars} unit={card.unit} highlightTop={card.highlightTop} label={card.title} />
    </>
  );
}
