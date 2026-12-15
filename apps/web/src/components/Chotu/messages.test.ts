import type { ChotuMessage } from './messages';
import { hasContent, unansweredQuestions } from './messages';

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
