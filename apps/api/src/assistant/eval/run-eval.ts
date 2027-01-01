/**
 * Live check of Chotu's tool choice (REST-156 addendum): sends every question in questions.ts to
 * the real model and reports which data set and input shape it picked, and how long it took.
 * It uses tokens, so it isn't part of CI; run it before a release or after changing the prompt
 * or the data sets:
 *
 *   yarn workspace @rms/api chotu:eval                      # main model (AI_MODEL_ASSISTANT)
 *   yarn workspace @rms/api chotu:eval --fallback           # the backup model
 *   yarn workspace @rms/api chotu:eval --email=owner@x.com --only=void --pace=0
 *
 * The questions run against that user's restaurant (default: the first owner in the database).
 * Questions with a `reply` language run the whole answer (tool call, then text) and also check
 * the reply is in that language.
 */
import type { ConfigService } from '@nestjs/config';
import { generateText, type LanguageModel, stepCountIs } from 'ai';

import { usageDay } from '../../ai/usage/ai-quota.service';
import type { Actor } from '../../common/auth/authenticated-request';
import { PrismaService } from '../../common/database/prisma.service';
import { buildSystemPrompt } from '../assistant.prompt';
import { assistantModel } from '../assistant-model';
import { AssistantToolsRepository } from '../tools/assistant-tools.repository';
import { allowedDomains, ASSISTANT_TOOLS, buildTools } from '../tools/index';
import { EVAL_QUESTIONS, inputShape } from './questions';
import { replyLanguage } from './reply-language';

const TIMEOUT_MS = 60_000;
/** Gap between questions; the default keeps a free-tier key under 15 requests a minute. */
const DEFAULT_PACE_MS = 4_500;

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

function loadEnv(): void {
  for (const file of ['../../.env', '.env']) {
    try {
      process.loadEnvFile(file);
      return;
    } catch {
      // Try the next location.
    }
  }
}

/** Every key of `expected` matches in `actual` (filter objects compared key by key). */
function matches(expected: Record<string, unknown>, actual: Record<string, unknown>): string[] {
  const misses: string[] = [];
  for (const [key, value] of Object.entries(expected)) {
    const got = actual[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = matches(
        value as Record<string, unknown>,
        (got ?? {}) as Record<string, unknown>,
      );
      misses.push(...nested.map((m) => `${key}.${m}`));
    } else if (JSON.stringify(value) !== JSON.stringify(got)) {
      misses.push(`${key}=${JSON.stringify(got)} (want ${JSON.stringify(value)})`);
    }
  }
  return misses;
}

/** A call that names no measures uses the data set's defaults; compare it as that. */
function withDefaultMeasures(
  input: Record<string, unknown>,
  defaults: readonly string[] | undefined,
): Record<string, unknown> {
  return Array.isArray(input.measures) || !defaults ? input : { ...input, measures: [...defaults] };
}

async function main(): Promise<void> {
  loadEnv();
  const config = { get: (key: string) => process.env[key] } as unknown as ConfigService;
  const chosen = assistantModel(config);
  const useFallback = process.argv.includes('--fallback');
  const modelId = useFallback ? chosen.fallback?.modelId : chosen.modelId;
  const model: LanguageModel | null = useFallback
    ? (chosen.fallback?.create() ?? null)
    : chosen.create();
  if (!model) throw new Error('No model: set AI_PROVIDER=gemini and GEMINI_API_KEY in .env');

  const prisma = new PrismaService();
  try {
    const email = arg('email');
    const user = await prisma.user.findFirstOrThrow({
      where: email ? { email } : { role: { isOwner: true } },
      include: { role: true, restaurant: true },
      orderBy: { createdAt: 'asc' },
    });
    const actor: Actor = {
      restaurantId: user.restaurantId,
      userId: user.id,
      roleId: user.roleId,
      role: user.role.name,
      isOwner: user.role.isOwner,
      permissions: [],
      emailVerifiedAt: null,
      features: [],
      subscription: null,
    };
    if (!actor.isOwner) throw new Error('Use an owner account so every data set is available');
    const { restaurant } = user;
    const now = new Date();
    const todayIso = usageDay(now, restaurant.timezone).toISOString().slice(0, 10);
    const ctx = {
      actor,
      timezone: restaurant.timezone,
      today: todayIso,
      repo: new AssistantToolsRepository(prisma),
    };
    const system = buildSystemPrompt({
      restaurantName: restaurant.name,
      today: new Intl.DateTimeFormat('en-GB', {
        timeZone: restaurant.timezone,
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(now),
      todayIso,
      timezone: restaurant.timezone,
      currency: restaurant.currency,
      domains: allowedDomains(actor),
    });
    const tools = buildTools(ctx);
    const only = arg('only')?.toLowerCase();
    const questions = EVAL_QUESTIONS.filter(
      (q) => !only || q.question.toLowerCase().includes(only) || q.tool.toLowerCase() === only,
    );

    console.log(`Chotu eval · ${modelId} · ${restaurant.name} · ${questions.length} questions\n`);
    let passed = 0;
    const times: number[] = [];
    const pace = Number(arg('pace') ?? DEFAULT_PACE_MS);
    let lastStart = 0;
    for (const q of questions) {
      const wait = lastStart + pace - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastStart = Date.now();
      const startedAt = Date.now();
      let line: string;
      try {
        const result = await generateText({
          model,
          system,
          messages: [{ role: 'user', content: q.question }],
          tools,
          // The tool call is enough unless the reply (language, wording) is checked too.
          stopWhen: stepCountIs(q.reply || q.tool === 'none' ? 3 : 1),
          temperature: 0.2,
          maxOutputTokens: 2048,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(TIMEOUT_MS),
          providerOptions: { google: { thinkingConfig: { thinkingLevel: 'low' } } },
        });
        const call = result.steps[0]?.toolCalls[0];
        const input = (call?.input ?? {}) as Record<string, unknown>;
        const misses =
          q.tool === 'none'
            ? call
              ? [`called ${call.toolName} (want no tool)`]
              : []
            : !call
              ? ['no tool call']
              : call.toolName !== q.tool
                ? [`tool=${call.toolName} (want ${q.tool})`]
                : matches(
                    inputShape(q.input),
                    inputShape(
                      withDefaultMeasures(
                        input,
                        ASSISTANT_TOOLS.find((t) => t.name === call.toolName)?.defaultMeasuresFor?.(
                          String(input.rankBy ?? 'value'),
                        ),
                      ),
                    ),
                  );
        if (q.replyMatches && !q.replyMatches.test(result.text)) {
          misses.push(`reply should match ${q.replyMatches}: ${result.text}`);
        }
        if (q.replyAvoids?.test(result.text)) {
          misses.push(`reply should not match ${q.replyAvoids}: ${result.text}`);
        }
        if (q.reply) {
          const got = result.text.trim() ? replyLanguage(result.text) : 'no reply';
          if (got !== q.reply) misses.push(`reply in ${got} (want ${q.reply}): ${result.text}`);
        }
        const ok = misses.length === 0;
        if (ok) passed++;
        const ms = Date.now() - startedAt;
        times.push(ms);
        line = `${ok ? 'PASS' : 'FAIL'} ${String(ms).padStart(6)}ms  ${q.question}`;
        if (!ok) line += `\n       ${misses.join('; ')}\n       got ${JSON.stringify(input)}`;
      } catch (error) {
        times.push(Date.now() - startedAt);
        line = `ERR  ${String(Date.now() - startedAt).padStart(6)}ms  ${q.question}\n       ${error instanceof Error ? error.message : String(error)}`;
      }
      console.log(line);
    }
    const sorted = [...times].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    console.log(
      `\n${passed}/${questions.length} chose the expected data set and input · median ${median}ms · slowest ${sorted[sorted.length - 1] ?? 0}ms`,
    );
    process.exitCode = passed === questions.length ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
