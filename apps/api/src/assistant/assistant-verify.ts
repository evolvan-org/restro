import type { StreamTextTransform, TextStreamPart, ToolSet } from 'ai';

import { MAX_RANGE_DAYS } from './tools/shared';

/*
 * Checks Chotu's reply against the tool results it was written from (REST-156). A fast model can
 * state a figure that is in no result, or name the wrong row as "the top". Nothing in the stream
 * caught that, so the reply is checked here before it is shown. Plain code, no extra model call.
 */

export type VerifyIssue = { kind: 'NUMBER' | 'RANKING'; detail: string };

export const UNVERIFIED_REPLY =
  "I couldn't confirm the figures in my answer against your data, so I'm not showing them. " +
  'The cards have the exact numbers; ask again, or ask more specifically.';

const MONTHS = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';
const MONTH_NAME = `(?:${MONTHS})[a-z]*`;
/** Day ranges and dates in prose ("14–17 Dec 2026", "Dec 17", "2026-12-01") are not figures. */
const DATE_LIKE = [
  new RegExp(`\\b\\d{1,2}(?:\\s?[–-]\\s?\\d{1,2})?\\s+${MONTH_NAME}(?:\\s+\\d{4})?`, 'gi'),
  new RegExp(`\\b${MONTH_NAME}\\s+\\d{1,2}(?:\\s*,?\\s*\\d{4})?`, 'gi'),
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b(?:19|20)\d{2}\b/g,
];
/** More numbers than this in one summary and derived sums stop being worth computing. */
const MAX_DERIVED = 60;

/** Every number in the tool summaries, plus the digits inside their strings (dates, labels). */
function collectNumbers(value: unknown, into: number[]): void {
  if (typeof value === 'number' && Number.isFinite(value)) into.push(Math.abs(value));
  else if (typeof value === 'string') {
    for (const m of value.matchAll(/\d+(?:\.\d+)?/g)) into.push(Number(m[0]));
  } else if (Array.isArray(value)) value.forEach((v) => collectNumbers(v, into));
  else if (value && typeof value === 'object') {
    Object.values(value).forEach((v) => collectNumbers(v, into));
  }
}

/** The figures a reply may legitimately quote: results, and sums or differences of two of them. */
function allowedNumbers(summaries: readonly unknown[]): number[] {
  const out: number[] = [];
  for (const summary of summaries) {
    const own: number[] = [];
    collectNumbers(summary, own);
    out.push(...own);
    const base = own.slice(0, MAX_DERIVED);
    for (let i = 0; i < base.length; i++) {
      for (let j = i + 1; j < base.length; j++) {
        out.push(base[i]! + base[j]!, Math.abs(base[i]! - base[j]!));
      }
    }
  }
  return out;
}

type Figure = { text: string; value: number; percent: boolean };

/** Figures worth checking: amounts (₹), percentages, and plain numbers of 100 or more. */
export function figuresIn(reply: string): Figure[] {
  let text = reply;
  for (const pattern of DATE_LIKE) text = text.replace(pattern, ' ');
  const figures: Figure[] = [];
  for (const m of text.matchAll(/(₹\s?)?(\d[\d,]*(?:\.\d+)?)(\s?%)?(\s?(?:lakh|crore|k)\b)?/gi)) {
    if (m[4]) continue; // "1.2 lakh" is a different unit from the data; not checkable
    const value = Number(m[2]!.replace(/,/g, ''));
    if (!Number.isFinite(value)) continue;
    const money = Boolean(m[1]);
    const percent = Boolean(m[3]);
    if (money || percent || value >= 100) figures.push({ text: m[0].trim(), value, percent });
  }
  return figures;
}

function isAllowed(figure: Figure, allowed: readonly number[]): boolean {
  // A rounded figure (₹2,796 for 2,796.13, 69.3% for 69.33) is fine; a different one is not.
  const tolerance = figure.percent ? 0.06 : 0.51;
  return allowed.some((n) => Math.abs(n - figure.value) <= tolerance);
}

const SUPERLATIVE =
  /\b(top|most|highest|biggest|largest|best|leading|led|lowest|least|worst|greatest|fell|dropped|declined)\b/i;

type Summary = { groups?: unknown };

function groupLabels(summary: unknown): string[] {
  const groups = (summary as Summary | null)?.groups;
  if (!Array.isArray(groups)) return [];
  return groups
    .map((g) => (g as { label?: unknown } | null)?.label)
    .filter((l): l is string => typeof l === 'string' && l.length >= 3);
}

/**
 * Problems with a reply:
 * - NUMBER: a figure that is in no tool result (and is not a sum or difference of two of them).
 * - RANKING: the reply names rows of the last grouped result with a "top / most / biggest" claim
 *   but leaves out that result's first row, which is the answer to such a question.
 */
export function verifyAnswer(reply: string, summaries: readonly unknown[]): VerifyIssue[] {
  // Results that are errors carry no figures; what the reply says then (the 366-day limit, a
  // name that was not found) is not data to check.
  const data = summaries.filter((s) => !(s && typeof s === 'object' && 'error' in s));
  if (!data.length) return [];
  const issues: VerifyIssue[] = [];

  const allowed = [...allowedNumbers(data), MAX_RANGE_DAYS];
  for (const figure of figuresIn(reply)) {
    if (!isAllowed(figure, allowed)) {
      issues.push({ kind: 'NUMBER', detail: `${figure.text} is not in the results` });
    }
  }

  const grouped = [...data].reverse().find((s) => groupLabels(s).length);
  if (grouped && SUPERLATIVE.test(reply)) {
    const labels = groupLabels(grouped);
    const lower = reply.toLowerCase();
    const mentioned = labels.filter((l) => lower.includes(l.toLowerCase()));
    const first = labels[0]!;
    if (mentioned.length && !lower.includes(first.toLowerCase())) {
      issues.push({ kind: 'RANKING', detail: `the first row "${first}" is not mentioned` });
    }
  }
  return issues;
}

/**
 * A stream transform that holds each piece of reply text until it is complete, checks it against
 * the tool results seen so far, and swaps in {@link UNVERIFIED_REPLY} when a figure or a ranking
 * claim does not match. Everything else passes straight through, so cards and steps are not
 * delayed; only the one or two sentences of text wait for the check.
 */
export function verifyReplyTransform<TOOLS extends ToolSet>(
  onUnverified: (issues: VerifyIssue[], reply: string) => void,
): StreamTextTransform<TOOLS> {
  return () => {
    const summaries: unknown[] = [];
    let held: TextStreamPart<TOOLS>[] = [];
    let text = '';
    let holding = false;
    return new TransformStream<TextStreamPart<TOOLS>, TextStreamPart<TOOLS>>({
      transform(chunk, controller) {
        switch (chunk.type) {
          case 'tool-result': {
            const output = (chunk as { output?: unknown }).output;
            if (output && typeof output === 'object' && 'summary' in output) {
              summaries.push((output as { summary: unknown }).summary);
            }
            controller.enqueue(chunk);
            return;
          }
          case 'text-start':
            holding = true;
            held = [chunk];
            text = '';
            return;
          case 'text-delta':
            if (!holding) {
              controller.enqueue(chunk);
              return;
            }
            held.push(chunk);
            text += chunk.text;
            return;
          case 'text-end': {
            if (!holding) {
              controller.enqueue(chunk);
              return;
            }
            holding = false;
            const issues = verifyAnswer(text, summaries);
            if (issues.length) {
              onUnverified(issues, text);
              controller.enqueue(held[0]!);
              controller.enqueue({ type: 'text-delta', id: chunk.id, text: UNVERIFIED_REPLY });
            } else {
              for (const part of held) controller.enqueue(part);
            }
            controller.enqueue(chunk);
            held = [];
            return;
          }
          default:
            controller.enqueue(chunk);
        }
      },
      flush(controller) {
        // The stream ended mid-text (stopped, timed out): release what was held, unchecked.
        for (const part of held) controller.enqueue(part);
      },
    });
  };
}
