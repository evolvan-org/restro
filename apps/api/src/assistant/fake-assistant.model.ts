import { randomUUID } from 'node:crypto';

import type {
  LanguageModelV3CallOptions,
  LanguageModelV3Prompt,
  LanguageModelV3StreamPart,
} from '@ai-sdk/provider';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';

import { addDays } from './tools/shared';

/**
 * The offline Chotu (`AI_PROVIDER=fake`): routes on the question with regexes, calls one real tool
 * (against the real database), then answers with a fixed sentence built from the tool summary.
 * Reports 1200 input / 60 output tokens per step so the usage pipeline is exercised.
 */

type ToolCall = { toolName: string; input: Record<string, unknown> };

const USAGE = {
  inputTokens: { total: 1200, noCache: 1200, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 60, text: 60, reasoning: 0 },
};

function todayFrom(prompt: LanguageModelV3Prompt): string {
  const system = prompt.find((m) => m.role === 'system');
  const match = system?.role === 'system' ? /\((\d{4}-\d{2}-\d{2})\)/.exec(system.content) : null;
  return match?.[1] ?? new Date().toISOString().slice(0, 10);
}

function lastUserText(prompt: LanguageModelV3Prompt): string {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const message = prompt[i];
    if (message?.role === 'user') {
      return message.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ');
    }
  }
  return '';
}

function previousToolCall(prompt: LanguageModelV3Prompt): ToolCall | null {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const message = prompt[i];
    if (message?.role !== 'assistant') continue;
    for (const part of [...message.content].reverse()) {
      if (part.type === 'tool-call') {
        const input =
          typeof part.input === 'string' ? (JSON.parse(part.input) as unknown) : part.input;
        return { toolName: part.toolName, input: (input ?? {}) as Record<string, unknown> };
      }
    }
  }
  return null;
}

function lastChristmas(today: string): string {
  const year = Number(today.slice(0, 4));
  const thisYear = `${year}-12-25`;
  return thisYear <= today ? thisYear : `${year - 1}-12-25`;
}

function previousMonth(today: string): { from: string; to: string } {
  const firstOfThisMonth = `${today.slice(0, 7)}-01`;
  const to = addDays(firstOfThisMonth, -1);
  return { from: `${to.slice(0, 7)}-01`, to };
}

function mondayOf(today: string): string {
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(today, -weekday);
}

/** Which tool the scripted model calls for a question; null means answer in text only. */
export function routeQuestion(prompt: LanguageModelV3Prompt): ToolCall | null {
  const text = lastUserText(prompt).toLowerCase();
  const today = todayFrom(prompt);
  const thisMonth = { from: `${today.slice(0, 7)}-01`, to: today };
  if (/reserv|booking/.test(text)) {
    const day = lastChristmas(today);
    return {
      toolName: 'reservations',
      input: { dateField: 'created', from: day, to: day, mode: 'list' },
    };
  }
  if (/void/.test(text)) {
    return {
      toolName: 'voidsAndLoss',
      input: { ...previousMonth(today), groupBy: 'dish', measures: ['voids', 'lossValue'] },
    };
  }
  if (/table|revenue/.test(text)) {
    return { toolName: 'sales', input: { ...thisMonth, groupBy: 'table', measures: ['netSales'] } };
  }
  if (/dish|re-?order/.test(text)) {
    return {
      toolName: 'dishes',
      input: { from: addDays(today, -29), to: today, groupBy: 'dish', limit: 8 },
    };
  }
  if (/wast/.test(text)) {
    return { toolName: 'waste', input: { from: mondayOf(today), to: today } };
  }
  if (/stock/.test(text)) {
    return { toolName: 'stock', input: { filters: { lowOnly: true } } };
  }
  if (/last month/.test(text)) {
    const previous = previousToolCall(prompt);
    if (previous) return { ...previous, input: { ...previous.input, ...previousMonth(today) } };
  }
  return null;
}

const rupees = (value: unknown): string =>
  `₹${Number(value ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

type Summary = Record<string, unknown> & {
  totals?: Record<string, number | null>;
  groups?: (Record<string, unknown> & { label: string })[];
};

/** The fixed answer after a tool result, from the summary the model was given. */
export function answerFromSummary(toolName: string, summary: Summary): string {
  if (summary.error === 'RANGE_TOO_LONG') return 'I can look at up to 366 days at a time.';
  if (summary.error === 'FILTER_NO_MATCH') {
    return `I couldn't find "${String(summary.value)}". Did you mean ${String((summary.suggestions as string[] | undefined)?.[0] ?? 'something else')}?`;
  }
  if (summary.error) return "That date range doesn't look right. Could you say it another way?";
  const top = summary.groups?.[0];
  switch (toolName) {
    case 'reservations':
      return `Ji, ${String(summary.bookings)} bookings match.`;
    case 'sales':
      return typeof summary.insight === 'string'
        ? `${summary.insight}. Net sales were ${rupees(summary.totals?.netSales)} in all.`
        : 'No paid bills in that range yet.';
    case 'dishes':
      return top ? `${top.label} is your top seller.` : 'No paid orders in that range yet.';
    case 'voidsAndLoss':
      return top
        ? `${top.label} was voided most (${String(top.voids)} times). Real loss from voids was ${rupees(summary.totals?.lossValue)}.`
        : 'No voids in that range.';
    case 'waste':
      return `You wasted ${rupees(summary.totals?.cost)} across ${String(summary.totals?.entries)} entries.`;
    case 'stock':
      return `${String(summary.lowItems)} items are low on stock.`;
    default:
      return "Here's what I found.";
  }
}

function textParts(text: string): LanguageModelV3StreamPart[] {
  const id = randomUUID();
  const words = text.split(/(?<= )/);
  return [
    { type: 'text-start', id },
    ...words.map((delta): LanguageModelV3StreamPart => ({ type: 'text-delta', id, delta })),
    { type: 'text-end', id },
  ];
}

export function fakeStreamParts(options: LanguageModelV3CallOptions): LanguageModelV3StreamPart[] {
  const prompt = options.prompt;
  const last = prompt[prompt.length - 1];
  const start: LanguageModelV3StreamPart = { type: 'stream-start', warnings: [] };
  if (last?.role === 'tool') {
    const result = last.content.find((part) => part.type === 'tool-result');
    const output = result?.type === 'tool-result' ? result.output : null;
    const summary =
      output?.type === 'json' && output.value && typeof output.value === 'object'
        ? (output.value as Record<string, unknown>)
        : {};
    return [
      start,
      ...textParts(
        answerFromSummary(result?.type === 'tool-result' ? result.toolName : '', summary),
      ),
      { type: 'finish', usage: USAGE, finishReason: { unified: 'stop', raw: 'stop' } },
    ];
  }
  const call = routeQuestion(prompt);
  if (!call) {
    return [
      start,
      ...textParts('I can answer questions about reservations, sales, dishes, stock and waste.'),
      { type: 'finish', usage: USAGE, finishReason: { unified: 'stop', raw: 'stop' } },
    ];
  }
  return [
    start,
    {
      type: 'tool-call',
      toolCallId: randomUUID(),
      toolName: call.toolName,
      input: JSON.stringify(call.input),
    },
    { type: 'finish', usage: USAGE, finishReason: { unified: 'tool-calls', raw: 'tool-calls' } },
  ];
}

/** Streams the parts with a delay and, like a real provider's fetch, stops on abort. */
export function abortableStream(
  chunks: LanguageModelV3StreamPart[],
  chunkDelayInMs: number,
  signal: AbortSignal | undefined,
): ReadableStream<LanguageModelV3StreamPart> {
  const source = simulateReadableStream({ chunks, chunkDelayInMs }).getReader();
  return new ReadableStream<LanguageModelV3StreamPart>({
    async pull(controller) {
      if (signal?.aborted) {
        controller.error(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        return;
      }
      const { done, value } = await source.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: () => source.cancel(),
  });
}

export function createFakeAssistantModel(chunkDelayInMs = 25): MockLanguageModelV3 {
  return new MockLanguageModelV3({
    provider: 'fake',
    modelId: 'fake-chotu',
    doStream: (options) =>
      Promise.resolve({
        stream: abortableStream(fakeStreamParts(options), chunkDelayInMs, options.abortSignal),
      }),
  });
}
