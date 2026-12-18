import { assistantChatRequestSchema } from '@rms/api-contract';

import { startAtQuestion, thinkingFor } from './assistant.service';

const msg = (role: 'user' | 'assistant', id: string): { role: string; id: string } => ({
  role,
  id,
});

describe('Chotu history window', () => {
  it('leaves a window that already opens on a question alone', () => {
    const window = [msg('user', 'q1'), msg('assistant', 'a1'), msg('user', 'q2')];
    expect(startAtQuestion(window)).toEqual(window);
  });

  it('drops leading answers whose question was cut off by the 20-message window', () => {
    const window = [
      msg('assistant', 'a1'),
      msg('assistant', 'a2'),
      msg('user', 'q2'),
      msg('assistant', 'a3'),
    ];
    expect(startAtQuestion(window).map((m) => m.id)).toEqual(['q2', 'a3']);
  });

  it('handles an empty window and one with no question', () => {
    expect(startAtQuestion([])).toEqual([]);
    const answersOnly = [msg('assistant', 'a1')];
    expect(startAtQuestion(answersOnly)).toEqual(answersOnly);
  });
});

describe('Chotu chat request', () => {
  const body = (text: string): unknown => ({
    threadId: null,
    message: {
      id: '5f0e6c1e-3d8c-4b1a-9a43-0d0c3b4f8a11',
      role: 'user',
      parts: [{ type: 'text', text }],
    },
  });

  it('rejects an empty or whitespace-only question as "Invalid question"', () => {
    for (const text of ['', '   ', '\n\t ']) {
      const result = assistantChatRequestSchema.safeParse(body(text));
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues)).toContain('Invalid question');
    }
  });

  it('rejects a question over the limit with a plain message', () => {
    const result = assistantChatRequestSchema.safeParse(body('a'.repeat(1001)));
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('up to 1000 characters');
  });

  it('accepts emoji and Hindi questions', () => {
    expect(assistantChatRequestSchema.safeParse(body('📈💰?')).success).toBe(true);
    expect(assistantChatRequestSchema.safeParse(body('aaj kitna sale hua?')).success).toBe(true);
  });
});

describe('Chotu thinking level', () => {
  it('keeps a plain lookup fast', () => {
    for (const q of ['sales today?', 'top 5 dishes this month', 'how many covers are booked?']) {
      expect(thinkingFor(q)).toBe('low');
    }
  });

  it('thinks longer about comparisons, "why" and two-part questions', () => {
    for (const q of [
      'which category dropped most vs last month, and which dishes drove it?',
      'why are sales down this week?',
      'compare lunch and dinner revenue',
      'show the top dish and which table sold it',
    ]) {
      expect(thinkingFor(q)).toBe('medium');
    }
  });
});
