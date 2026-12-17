import type { ChotuMessage } from './messages';
import { hasContent, messageCards, unansweredQuestions } from './messages';

const user = (id: string): ChotuMessage => ({
  id,
  role: 'user',
  parts: [{ type: 'text', text: `question ${id}` }],
});
const answer = (id: string, text = 'answer'): ChotuMessage => ({
  id,
  role: 'assistant',
  parts: text ? [{ type: 'text', text }] : [],
});

describe('unanswered questions', () => {
  it('finds questions without an answer that has content', () => {
    const messages = [user('q1'), answer('a1'), user('q2'), answer('a2', ''), user('q3')];
    expect([...unansweredQuestions(messages, false)]).toEqual(['q2', 'q3']);
  });

  it('skips the question being answered right now', () => {
    expect([...unansweredQuestions([user('q1'), user('q2')], true)]).toEqual(['q1']);
    expect([...unansweredQuestions([user('q1'), answer('a1', '')], true)]).toEqual([]);
  });

  it('counts a tool call as content', () => {
    const toolOnly: ChotuMessage = {
      id: 'a1',
      role: 'assistant',
      parts: [
        {
          type: 'tool-sales',
          toolCallId: 'c1',
          state: 'input-available',
          input: {},
        },
      ],
    };
    expect(hasContent(toolOnly)).toBe(true);
    expect(hasContent(answer('a2', ''))).toBe(false);
  });
});

describe('message cards', () => {
  const salesCall = (toolCallId: string): ChotuMessage['parts'][number] => ({
    type: 'tool-sales',
    toolCallId,
    state: 'output-available',
    input: {},
    output: {
      cards: [
        {
          id: 'sales:0',
          kind: 'kpi',
          title: 'Sales',
          subtitle: '1 Dec',
          interpretation: 'How I read this',
          link: null,
          csvName: 'chotu-sales',
          tiles: [{ label: 'Net sales', value: 1, unit: 'money', hint: null }],
        },
      ],
      summary: {},
      followUps: [],
    },
  });

  it('gives every card in an answer a unique id, even across two calls of the same tool', () => {
    const message: ChotuMessage = {
      id: 'a1',
      role: 'assistant',
      parts: [salesCall('c1'), salesCall('c2')],
    };
    const ids = messageCards(message).map((card) => card.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it('numbers the cards when one answer is built from several calls', () => {
    const message: ChotuMessage = {
      id: 'a1',
      role: 'assistant',
      parts: [salesCall('c1'), salesCall('c2')],
    };
    expect(messageCards(message).map((card) => card.title)).toEqual(['1. Sales', '2. Sales']);
  });

  it('leaves the title alone for a single call', () => {
    const message: ChotuMessage = { id: 'a1', role: 'assistant', parts: [salesCall('c1')] };
    expect(messageCards(message).map((card) => card.title)).toEqual(['Sales']);
  });
});
