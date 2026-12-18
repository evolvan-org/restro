import {
  type AssistantCard,
  type AssistantMessageMetadata,
  type AssistantToolOutput,
  assistantToolOutputSchema,
} from '@rms/api-contract';
import { getToolName, isTextUIPart, isToolUIPart, type UIMessage } from 'ai';

import { stepLabel } from './format';

export type ChotuMessage = UIMessage<AssistantMessageMetadata>;

/** The parsed tool outputs of an assistant message, in order (invalid ones are skipped). */
export function toolOutputs(message: ChotuMessage): AssistantToolOutput[] {
  return message.parts.flatMap((part) => {
    if (!isToolUIPart(part) || part.state !== 'output-available') return [];
    const parsed = assistantToolOutputSchema.safeParse(part.output);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Every card of an answer, in order. Card ids are only unique within one tool call, so two calls
 * of the same tool in one answer would both produce `sales:0`; the call's position is prefixed
 * to keep each id (and React key) unique within the answer. An answer built from several calls
 * ("which category dropped, and which dishes drove it") numbers its cards so the canvas reads as
 * steps, in the order Chotu took them.
 */
export function messageCards(message: ChotuMessage): AssistantCard[] {
  const outputs = toolOutputs(message);
  const steps = outputs.filter((output) => output.cards.length).length;
  let step = 0;
  return outputs.flatMap((output, call) => {
    if (output.cards.length) step += 1;
    return output.cards.map((card) => ({
      ...card,
      id: `${call}.${card.id}`,
      title: steps > 1 ? `${step}. ${card.title}` : card.title,
    }));
  });
}

export function messageText(message: ChotuMessage): string {
  return message.parts
    .filter(isTextUIPart)
    .map((part) => part.text)
    .join('');
}

/** An answer with something to show: text or a tool call. Empty ones (failed, stopped) are hidden. */
export function hasContent(message: ChotuMessage): boolean {
  return message.parts.some(
    (part) => (isTextUIPart(part) && part.text.length > 0) || isToolUIPart(part),
  );
}

/**
 * User questions that never got an answer with content, by message id. While Chotu is still
 * answering, the latest question is not counted.
 */
export function unansweredQuestions(messages: ChotuMessage[], busy: boolean): Set<string> {
  const ids = new Set<string>();
  messages.forEach((message, i) => {
    if (message.role !== 'user') return;
    const next = messages[i + 1];
    const isLatest = messages.slice(i + 1).every((m) => m.role !== 'user');
    if (busy && isLatest) return;
    if (!next || next.role !== 'assistant' || !hasContent(next)) ids.add(message.id);
  });
  return ids;
}

export type Step = { key: string; label: string; state: 'active' | 'done' };

/**
 * Step chips for an assistant message: "Reading your question" until the first part, one chip per
 * tool call (done once its output arrives), then "Writing answer" while text streams.
 */
export function messageSteps(message: ChotuMessage, streaming: boolean): Step[] {
  const steps: Step[] = [];
  const tools = message.parts.filter(isToolUIPart);
  const hasText = message.parts.some((part) => isTextUIPart(part) && part.text.length > 0);
  if (!tools.length && !hasText) {
    return streaming ? [{ key: 'question', label: 'Reading your question', state: 'active' }] : [];
  }
  tools.forEach((part) => {
    const done = part.state === 'output-available' || part.state === 'output-error';
    steps.push({
      key: part.toolCallId,
      label: stepLabel(getToolName(part), part.input as Parameters<typeof stepLabel>[1]),
      state: done || !streaming ? 'done' : 'active',
    });
  });
  if (hasText) {
    steps.push({ key: 'answer', label: 'Writing answer', state: streaming ? 'active' : 'done' });
  }
  return steps;
}

/** The text of the user question that precedes `index`. */
export function questionBefore(messages: ChotuMessage[], index: number): string {
  for (let i = index - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role === 'user') return messageText(message);
  }
  return '';
}
