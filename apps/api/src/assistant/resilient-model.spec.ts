import type { LanguageModelV3, LanguageModelV3StreamPart } from '@ai-sdk/provider';
import { MockLanguageModelV3 } from 'ai/test';

import { CircuitBreaker, createResilientModel } from './resilient-model';

const FINISH: LanguageModelV3StreamPart = {
  type: 'finish',
  usage: {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  },
  finishReason: { unified: 'stop', raw: undefined },
};

/** A model that answers `text` straight away. */
const answering = (modelId: string, text: string) =>
  new MockLanguageModelV3({
    modelId,
    doStream: () =>
      Promise.resolve({
        stream: new ReadableStream<LanguageModelV3StreamPart>({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] });
            controller.enqueue({ type: 'text-start', id: 't' });
            controller.enqueue({ type: 'text-delta', id: 't', delta: text });
            controller.enqueue({ type: 'text-end', id: 't' });
            controller.enqueue(FINISH);
            controller.close();
          },
        }),
      }),
  });

/** A model that accepts the request and then sends nothing until aborted (a queued request). */
const silent = (modelId: string) => {
  const aborted: boolean[] = [];
  const model = new MockLanguageModelV3({
    modelId,
    doStream: (options) =>
      Promise.resolve({
        stream: new ReadableStream<LanguageModelV3StreamPart>({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] });
            options.abortSignal?.addEventListener('abort', () => {
              aborted.push(true);
              controller.error(new DOMException('Aborted', 'AbortError'));
            });
          },
        }),
      }),
  });
  return { model, aborted };
};

const failing = (modelId: string) =>
  new MockLanguageModelV3({
    modelId,
    doStream: () => Promise.reject(new Error('503 high demand')),
  });

async function textOf(model: LanguageModelV3, signal?: AbortSignal): Promise<string> {
  const { stream } = await model.doStream({ prompt: [], abortSignal: signal });
  let text = '';
  for await (const part of stream as unknown as AsyncIterable<LanguageModelV3StreamPart>) {
    if (part.type === 'text-delta') text += part.delta;
  }
  return text;
}

describe('createResilientModel', () => {
  it('uses the primary when it answers in time', async () => {
    const onFallback = jest.fn();
    const model = createResilientModel({
      primary: answering('main', 'from main'),
      fallback: answering('lite', 'from lite'),
      firstByteMs: 200,
      breaker: new CircuitBreaker(),
      onFallback,
    });
    await expect(textOf(model)).resolves.toBe('from main');
    expect(model.usedModelId).toBe('main');
    expect(onFallback).not.toHaveBeenCalled();
  });

  it('aborts a silent primary at the first-byte timeout and answers from the fallback', async () => {
    const main = silent('main');
    const onFallback = jest.fn();
    const model = createResilientModel({
      primary: main.model,
      fallback: answering('lite', 'from lite'),
      firstByteMs: 50,
      breaker: new CircuitBreaker(),
      onFallback,
    });
    await expect(textOf(model)).resolves.toBe('from lite');
    expect(main.aborted).toEqual([true]);
    expect(model.usedModelId).toBe('lite');
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(onFallback.mock.calls[0]?.[0]).toMatch(/main sent nothing within 50ms/);
  });

  it('falls back on an error and stays on the fallback for later steps', async () => {
    const primary = failing('main');
    const onFallback = jest.fn();
    const model = createResilientModel({
      primary,
      fallback: answering('lite', 'from lite'),
      firstByteMs: 200,
      breaker: new CircuitBreaker(),
      onFallback,
    });
    await expect(textOf(model)).resolves.toBe('from lite');
    await expect(textOf(model)).resolves.toBe('from lite');
    expect(primary.doStreamCalls).toHaveLength(1);
    expect(onFallback).toHaveBeenCalledTimes(1);
  });

  it('does not fall back when the caller aborted', async () => {
    const main = silent('main');
    const fallback = answering('lite', 'from lite');
    const controller = new AbortController();
    const model = createResilientModel({
      primary: main.model,
      fallback,
      firstByteMs: 5_000,
      breaker: new CircuitBreaker(),
      onFallback: jest.fn(),
    });
    const pending = textOf(model, controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(fallback.doStreamCalls).toHaveLength(0);
  });

  it('skips the primary while its breaker is open', async () => {
    const breaker = new CircuitBreaker();
    for (let i = 0; i < 3; i++) breaker.failure('main');
    const primary = answering('main', 'from main');
    const model = createResilientModel({
      primary,
      fallback: answering('lite', 'from lite'),
      firstByteMs: 200,
      breaker,
      onFallback: jest.fn(),
    });
    await expect(textOf(model)).resolves.toBe('from lite');
    expect(primary.doStreamCalls).toHaveLength(0);
  });
});

describe('CircuitBreaker', () => {
  it('opens after 3 failures in 5 minutes and closes after 2 minutes', () => {
    let now = 0;
    const breaker = new CircuitBreaker(undefined, () => now);
    expect(breaker.failure('m')).toBe(false);
    now = 60_000;
    expect(breaker.failure('m')).toBe(false);
    now = 120_000;
    expect(breaker.failure('m')).toBe(true);
    expect(breaker.isOpen('m')).toBe(true);
    now = 120_000 + 2 * 60_000;
    expect(breaker.isOpen('m')).toBe(false);
  });

  it('forgets failures older than the window and resets on success', () => {
    let now = 0;
    const breaker = new CircuitBreaker(undefined, () => now);
    breaker.failure('m');
    breaker.failure('m');
    now = 6 * 60_000;
    expect(breaker.failure('m')).toBe(false);
    breaker.success('m');
    breaker.failure('m');
    breaker.failure('m');
    expect(breaker.isOpen('m')).toBe(false);
  });
});
