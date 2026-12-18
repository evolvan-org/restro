import { findMisses, maskDigits } from './assistant-misses';

describe('Chotu miss log', () => {
  const toolPart = (name: string, summary: Record<string, unknown>, input: unknown = {}) => ({
    type: `tool-${name}`,
    state: 'output-available',
    input,
    output: { cards: [], followUps: [], summary },
  });

  it('logs every tool call that returned an error', () => {
    const misses = findMisses({
      question: 'which dish is voided most?',
      parts: [
        toolPart('dishes', { error: 'FILTER_NO_MATCH', suggestions: ['Paneer Tikka'] }),
        toolPart('dishes', { totals: { quantity: 3 } }),
        { type: 'text', text: 'Paneer Tikka.' },
      ],
      status: 'COMPLETED',
      timedOut: false,
    });
    expect(misses).toEqual([
      {
        kind: 'TOOL_ERROR',
        toolName: 'dishes',
        detail: { input: {}, result: { error: 'FILTER_NO_MATCH', suggestions: ['Paneer Tikka'] } },
      },
    ]);
  });

  it('logs a data question answered without a tool, but not small talk', () => {
    const answered = (question: string) =>
      findMisses({
        question,
        parts: [{ type: 'text', text: 'ok' }],
        status: 'COMPLETED',
        timedOut: false,
      });
    expect(answered('How many covers did we do yesterday?')).toEqual([{ kind: 'NO_TOOL' }]);
    expect(answered('kitne bills cancel hue?')).toEqual([{ kind: 'NO_TOOL' }]);
    expect(answered('thanks Chotu!')).toEqual([]);
  });

  it('tells a timeout from a failure and ignores user aborts', () => {
    const base = { question: 'sales?', parts: [] };
    expect(findMisses({ ...base, status: 'FAILED', timedOut: true })[0]?.kind).toBe('TIMEOUT');
    expect(findMisses({ ...base, status: 'FAILED', timedOut: false })[0]?.kind).toBe('FAILED');
    expect(findMisses({ ...base, status: 'ABORTED', timedOut: false })).toEqual([]);
  });

  it('masks phone numbers in questions', () => {
    expect(maskDigits('bookings for +91 98765 43321 today')).toBe('bookings for 91xxxx today');
    expect(maskDigits('top 10 dishes in 2026')).toBe('top 10 dishes in 2026');
  });
});
