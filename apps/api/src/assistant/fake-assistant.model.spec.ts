import type { LanguageModelV3Prompt } from '@ai-sdk/provider';

import { answerFromSummary, routeQuestion } from './fake-assistant.model';

const system = { role: 'system' as const, content: 'Today is Friday, 11 Dec 2026 (2026-12-11).' };
const user = (text: string) => ({
  role: 'user' as const,
  content: [{ type: 'text' as const, text }],
});

describe('fake Chotu routing', () => {
  it('maps the example questions to their data sets', () => {
    const route = (text: string) => routeQuestion([system, user(text)]);
    expect(route('Which reservations were created on 25th December?')).toEqual({
      toolName: 'reservations',
      input: { dateField: 'created', from: '2025-12-25', to: '2025-12-25', mode: 'list' },
    });
    expect(route('Which table contributed the most revenue this month?')).toEqual({
      toolName: 'sales',
      input: { from: '2026-12-01', to: '2026-12-11', groupBy: 'table', measures: ['netSales'] },
    });
    expect(route('which dish is mostly voided in past month')).toEqual({
      toolName: 'voidsAndLoss',
      input: {
        from: '2026-11-01',
        to: '2026-11-30',
        groupBy: 'dish',
        measures: ['voids', 'lossValue'],
      },
    });
    expect(route('Which dishes are highly re-ordered?')?.input).toMatchObject({
      from: '2026-11-12',
      to: '2026-12-11',
    });
    expect(route('How much did we waste this week?')?.input).toEqual({
      from: '2026-12-07',
      to: '2026-12-11',
    });
    expect(route('hello')).toBeNull();
  });

  it('re-runs the previous tool for the previous month', () => {
    const prompt: LanguageModelV3Prompt = [
      system,
      user('Which table made the most this month?'),
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'c1',
            toolName: 'sales',
            input: { from: '2026-12-01', to: '2026-12-11', groupBy: 'table' },
          },
        ],
      },
      user('and last month?'),
    ];
    expect(routeQuestion(prompt)).toEqual({
      toolName: 'sales',
      input: { from: '2026-11-01', to: '2026-11-30', groupBy: 'table' },
    });
  });

  it('answers from the summary', () => {
    expect(answerFromSummary('waste', { totals: { cost: 1240.5, entries: 3 } })).toBe(
      'You wasted ₹1,240.5 across 3 entries.',
    );
    expect(answerFromSummary('sales', { error: 'RANGE_TOO_LONG' })).toMatch(/366/);
    expect(
      answerFromSummary('dishes', {
        error: 'FILTER_NO_MATCH',
        value: 'biryni',
        suggestions: ['Chicken Biryani'],
      }),
    ).toBe('I couldn\'t find "biryni". Did you mean Chicken Biryani?');
  });
});
