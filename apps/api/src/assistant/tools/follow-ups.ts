import { spanDays } from './shared';

export type FollowUpContext = {
  /** Data set name: sales, dishes, reservations, voidsAndLoss, waste or stock. */
  dataset: string;
  /** What the answer was grouped by, if anything (time groupings included). */
  groupBy?: string;
  /** The answer already compared two periods. */
  compared: boolean;
  /** `list` answers are rows, not totals. */
  mode?: string;
  range: { from: string; to: string } | null;
  /** The first group of a grouped answer (the "winner"), for drill-down questions. */
  topLabel?: string;
  /** The answer ranked from the bottom (slowest / smallest first). */
  fromBottom?: boolean;
  /** The question was already narrowed to one item or category. */
  filtered?: boolean;
};

const TIME_GROUPS = ['day', 'week', 'month', 'weekday', 'hour', 'servicePeriod'];

/** A different way to look at the same data set, chosen by what the answer is not yet showing. */
function breakdowns(c: FollowUpContext): string[] {
  const by = c.groupBy;
  const asked: string[] = [];
  switch (c.dataset) {
    case 'sales':
      if (by !== 'day' && by !== 'week') asked.push('Show it day by day');
      if (by !== 'paymentMethod') asked.push('Split it by payment method');
      if (by !== 'weekday') asked.push('Which day of the week is busiest?');
      break;
    case 'dishes':
      if (by === 'dish') {
        asked.push('Which category sold the most?');
        asked.push(c.fromBottom ? 'And the best sellers?' : 'Which dishes sold the least?');
      } else if (by === 'category') {
        asked.push(
          c.topLabel
            ? `Which dishes sold the most in ${c.topLabel}?`
            : 'Which dishes sold the most?',
        );
      } else {
        asked.push('Which dishes sold the most?', 'Which category sold the most?');
      }
      break;
    case 'reservations':
      if (by !== 'partySize') asked.push('Bookings by party size');
      if (by !== 'status') asked.push('What is the no-show rate?');
      asked.push('Who are our most frequent guests?');
      break;
    case 'voidsAndLoss':
      if (by === 'dish' || by === 'category') asked.push('Which staff voided the most?');
      else asked.push('Which dishes were voided the most?');
      if (by !== 'reason') asked.push('What were the main void reasons?');
      break;
    case 'waste':
      if (by === 'reason') asked.push('Which items did we waste the most?');
      else asked.push('Break the waste down by reason');
      if (by !== 'station') asked.push('Which station wastes the most?');
      break;
    case 'stock':
      asked.push('What is running low?', 'How much is our stock worth?');
      break;
    default:
      break;
  }
  return asked;
}

/** Comparing is the natural next step, worded for the size of the range just shown. */
function comparison(c: FollowUpContext): string | null {
  if (c.compared || c.mode === 'list' || c.dataset === 'stock' || !c.range) return null;
  if (c.groupBy && TIME_GROUPS.includes(c.groupBy)) return null;
  const days = spanDays(c.range.from, c.range.to);
  if (days === 1) return 'How does that compare with the day before?';
  if (days <= 10) return 'How does that compare with the days before?';
  if (days <= 40) return 'How does that compare with last month?';
  return 'How does that compare with last year?';
}

/** After a comparison, the next question is why: drill into the biggest mover or change the lens. */
function afterComparison(c: FollowUpContext): string[] {
  const asked: string[] = [];
  if (c.groupBy === 'category' && c.topLabel) {
    asked.push(`Which dishes drove the change in ${c.topLabel}?`);
  } else if (c.groupBy === 'dish') {
    asked.push('Show the same by category');
  } else if (c.groupBy && !TIME_GROUPS.includes(c.groupBy)) {
    asked.push('Show it day by day');
  } else {
    asked.push(c.dataset === 'dishes' ? 'Which category changed the most?' : 'Show it day by day');
  }
  return asked;
}

/**
 * Up to two follow-up questions for the answer just given: usually one new view of the data and
 * one comparison, never the same thing the answer already showed. Each reads as a question the
 * owner could type, so it can be sent as is.
 */
export function suggestFollowUps(c: FollowUpContext): string[] {
  const out: string[] = [];
  const add = (text: string | null | undefined): void => {
    if (text && !out.includes(text) && out.length < 2) out.push(text);
  };
  if (c.compared) {
    for (const q of afterComparison(c)) add(q);
    for (const q of breakdowns(c)) add(q);
    return out;
  }
  const [firstView, ...otherViews] = breakdowns(c);
  add(firstView);
  add(comparison(c));
  for (const q of otherViews) add(q);
  return out;
}
