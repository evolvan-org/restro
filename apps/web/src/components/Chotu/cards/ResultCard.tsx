import type { AssistantCard } from '@rms/api-contract';
import type { ReactElement } from 'react';

import BarsCard from './BarsCard';
import CardShell from './CardShell';
import KpiCard from './KpiCard';
import LineCard from './LineCard';
import TableCard from './TableCard';
import TabsCard from './TabsCard';

function Body({ card }: { card: AssistantCard }): ReactElement {
  switch (card.kind) {
    case 'kpi':
      return <KpiCard card={card} />;
    case 'table':
      return <TableCard card={card} />;
    case 'bars':
      return <BarsCard card={card} />;
    case 'line':
      return <LineCard card={card} />;
    case 'tabs':
      return <TabsCard card={card} />;
  }
}

export default function ResultCard({
  card,
  delay,
}: {
  card: AssistantCard;
  delay?: number;
}): ReactElement {
  return (
    <CardShell card={card} delay={delay}>
      <Body card={card} />
    </CardShell>
  );
}

/** A stack of cards with the design's 0.1 s stagger. */
export function CardStack({ cards }: { cards: AssistantCard[] }): ReactElement {
  return (
    <div className="flex flex-col gap-3">
      {cards.map((card, i) => (
        <ResultCard key={card.id} card={card} delay={i * 0.1} />
      ))}
    </div>
  );
}
