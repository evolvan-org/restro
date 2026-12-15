import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { ConfigService } from '@nestjs/config';
import type { LanguageModel } from 'ai';

import { createFakeAssistantModel } from './fake-assistant.model';

export type AssistantModel = {
  provider: 'gemini' | 'fake';
  modelId: string;
  /** null when Chotu is unavailable (gemini without a key). */
  create(): LanguageModel | null;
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
  return {
    provider,
    modelId,
    create: () => (apiKey ? createGoogleGenerativeAI({ apiKey })(modelId) : null),
  };
}
