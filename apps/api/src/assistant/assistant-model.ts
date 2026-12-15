import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { LanguageModel } from 'ai';

import { createFakeAssistantModel } from './fake-assistant.model';

export type AssistantModel = {
  provider: 'gemini' | 'fake';
  modelId: string;
  /** null when Chotu is unavailable (gemini without a key). */
  create(): LanguageModel | null;
  /** The faster model a question switches to when the main one is slow or failing. */
  fallback?: { modelId: string; firstByteMs: number; create(): LanguageModel | null };
};

const logger = new Logger('AssistantModel');

/**
 * Logs every provider HTTP call: the AI SDK retries 429/5xx silently, so without this a slow or
 * overloaded model looks like a hang. The API key travels in a header and is never logged.
 */
export const loggingFetch =
  (label: string): typeof fetch =>
  async (input, init) => {
    const startedAt = Date.now();
    try {
      const response = await fetch(input, init);
      const ms = Date.now() - startedAt;
      if (response.ok) {
        logger.log(`${label} HTTP ${response.status} after ${ms}ms (headers; body streams next)`);
      } else {
        const detail = await response
          .clone()
          .text()
          .then((text) => text.replace(/\s+/g, ' ').slice(0, 300))
          .catch(() => '');
        logger.warn(`${label} HTTP ${response.status} after ${ms}ms: ${detail}`);
      }
      return response;
    } catch (error) {
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      logger.warn(`${label} request failed after ${Date.now() - startedAt}ms: ${reason}`);
      throw error;
    }
  };

/** Same rule as the scan features: `AI_PROVIDER` unset means Gemini in production, the fake elsewhere. */
export function assistantModel(config: ConfigService): AssistantModel {
  const configured = config.get<'gemini' | 'fake'>('AI_PROVIDER');
  const provider = configured ?? (config.get('NODE_ENV') === 'production' ? 'gemini' : 'fake');
  if (provider === 'fake') {
    return { provider, modelId: 'fake-chotu', create: () => createFakeAssistantModel() };
  }
  const apiKey = config.get<string>('GEMINI_API_KEY');
  const modelId = config.get<string>('AI_MODEL_ASSISTANT') ?? 'gemini-3.8-flash';
  const fallbackId = config.get<string>('AI_MODEL_ASSISTANT_FALLBACK') ?? 'gemini-3.5-flash-lite';
  const gemini = (id: string) => () =>
    apiKey ? createGoogleGenerativeAI({ apiKey, fetch: loggingFetch(`gemini/${id}`) })(id) : null;
  return {
    provider,
    modelId,
    create: gemini(modelId),
    fallback:
      fallbackId && fallbackId !== modelId
        ? {
            modelId: fallbackId,
            firstByteMs: config.get<number>('AI_ASSISTANT_FIRST_BYTE_MS') ?? 8000,
            create: gemini(fallbackId),
          }
        : undefined,
  };
}
