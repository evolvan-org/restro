import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
} from '@ai-sdk/provider';

/**
 * Skips a model that keeps failing (REST-156 addendum): after `failures` failures within
 * `windowMs` it is "open" for `cooldownMs`, so every user doesn't wait out the same outage.
 */
export class CircuitBreaker {
  private readonly failures = new Map<string, number[]>();
  private readonly openUntil = new Map<string, number>();

  constructor(
    private readonly options = { failures: 3, windowMs: 5 * 60_000, cooldownMs: 2 * 60_000 },
    private readonly now: () => number = Date.now,
  ) {}

  isOpen(modelId: string): boolean {
    const until = this.openUntil.get(modelId);
    if (until === undefined) return false;
    if (this.now() < until) return true;
    this.openUntil.delete(modelId);
    this.failures.delete(modelId);
    return false;
  }

  /** Returns true when this failure opened the breaker. */
  failure(modelId: string): boolean {
    const now = this.now();
    const recent = (this.failures.get(modelId) ?? []).filter(
      (at) => now - at < this.options.windowMs,
    );
    recent.push(now);
    this.failures.set(modelId, recent);
    if (recent.length < this.options.failures || this.isOpen(modelId)) return false;
    this.openUntil.set(modelId, now + this.options.cooldownMs);
    return true;
  }

  success(modelId: string): void {
    this.failures.delete(modelId);
  }
}

export class FirstByteTimeoutError extends Error {
  constructor(
    readonly modelId: string,
    readonly ms: number,
  ) {
    super(`${modelId} sent nothing within ${ms}ms`);
    this.name = 'FirstByteTimeoutError';
  }
}

export type ResilientModelOptions = {
  primary: LanguageModelV3;
  fallback: LanguageModelV3;
  /** How long the primary may take to send its first output before the fallback takes over. */
  firstByteMs: number;
  breaker: CircuitBreaker;
  /** Called once, when this question switches to the fallback; `reason` is for the log. */
  onFallback(reason: string): void;
};

type Started = {
  result: Awaited<ReturnType<LanguageModelV3['doStream']>>;
  reader: ReadableStreamDefaultReader<LanguageModelV3StreamPart>;
  head: LanguageModelV3StreamPart[];
};

/**
 * Starts a stream and waits for its first real output (anything after `stream-start`), so a model
 * that accepts the request and then sits in a queue counts as a failure. Resolves with what it read.
 */
async function startStream(
  model: LanguageModelV3,
  options: LanguageModelV3CallOptions,
  ms: number,
): Promise<Started> {
  const inner = new AbortController();
  const outer = options.abortSignal;
  const forward = (): void => inner.abort(outer?.reason);
  if (outer?.aborted) forward();
  outer?.addEventListener('abort', forward, { once: true });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      inner.abort();
      reject(new FirstByteTimeoutError(model.modelId, ms));
    }, ms);
  });
  const run = async (): Promise<Started> => {
    const result = await model.doStream({ ...options, abortSignal: inner.signal });
    const reader = result.stream.getReader();
    const head: LanguageModelV3StreamPart[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return { result, reader, head };
      if (value.type === 'error') throw value.error;
      head.push(value);
      if (value.type !== 'stream-start') return { result, reader, head };
    }
  };
  try {
    return await Promise.race([run(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function replay(started: Started): ReadableStream<LanguageModelV3StreamPart> {
  const { reader, head } = started;
  return new ReadableStream<LanguageModelV3StreamPart>({
    start(controller) {
      for (const part of head) controller.enqueue(part);
    },
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

/**
 * One question's model (REST-156 addendum): the primary must send its first output within
 * `firstByteMs`, otherwise (or on an error before any output, or while its breaker is open) the
 * question switches to the fallback for every later step. Nothing has reached the user before the
 * switch, so it is invisible apart from the status the caller shows. The fallback gets twice as
 * long before the question fails.
 */
export function createResilientModel(options: ResilientModelOptions): LanguageModelV3 & {
  /** The model that answered the last step. */
  readonly usedModelId: string;
} {
  const { primary, fallback, firstByteMs, breaker } = options;
  let switched = false;
  let used = primary.modelId;

  const switchToFallback = (reason: string): void => {
    if (switched) return;
    switched = true;
    options.onFallback(reason);
  };

  const viaFallback = async (call: LanguageModelV3CallOptions) => {
    used = fallback.modelId;
    const started = await startStream(fallback, call, firstByteMs * 2);
    return { ...started.result, stream: replay(started) };
  };

  return {
    specificationVersion: 'v3',
    provider: primary.provider,
    modelId: primary.modelId,
    supportedUrls: primary.supportedUrls,
    get usedModelId() {
      return used;
    },
    async doGenerate(call) {
      if (switched || breaker.isOpen(primary.modelId)) {
        switchToFallback(`${primary.modelId} is skipped for now`);
        used = fallback.modelId;
        return fallback.doGenerate(call);
      }
      try {
        const result = await primary.doGenerate(call);
        breaker.success(primary.modelId);
        return result;
      } catch (error) {
        if (call.abortSignal?.aborted) throw error;
        breaker.failure(primary.modelId);
        switchToFallback(error instanceof Error ? error.message : String(error));
        used = fallback.modelId;
        return fallback.doGenerate(call);
      }
    },
    async doStream(call) {
      if (switched) return viaFallback(call);
      if (breaker.isOpen(primary.modelId)) {
        switchToFallback(`${primary.modelId} failed repeatedly; skipping it for now`);
        return viaFallback(call);
      }
      try {
        const started = await startStream(primary, call, firstByteMs);
        breaker.success(primary.modelId);
        used = primary.modelId;
        return { ...started.result, stream: replay(started) };
      } catch (error) {
        // The user leaving or the overall timeout is not the model's fault.
        if (call.abortSignal?.aborted) throw error;
        breaker.failure(primary.modelId);
        switchToFallback(error instanceof Error ? error.message : String(error));
        return viaFallback(call);
      }
    },
  };
}
