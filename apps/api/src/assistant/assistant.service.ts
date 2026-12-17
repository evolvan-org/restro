import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';

import type { LanguageModelV3 } from '@ai-sdk/provider';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  API_ERROR_CODES,
  type AssistantBoard,
  type AssistantChatRequest,
  type AssistantMessageMetadata,
  type AssistantThread,
  type AssistantThreadList,
  type AssistantUsage,
} from '@rms/api-contract';
import {
  convertToModelMessages,
  createUIMessageStream,
  type LanguageModel,
  pipeUIMessageStreamToResponse,
  stepCountIs,
  streamText,
  type UIMessage,
  type UIMessageStreamWriter,
} from 'ai';

import { usageDay } from '../ai/usage/ai-quota.service';
import type { Actor } from '../common/auth/authenticated-request';
import { PrismaService } from '../common/database/prisma.service';
import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { buildSystemPrompt } from './assistant.prompt';
import { AssistantMissesRepository, findMisses } from './assistant-misses';
import type { AssistantModel } from './assistant-model';
import { AssistantThreadsRepository, type StoredMessage } from './assistant-threads.repository';
import { AssistantUsageService } from './assistant-usage.service';
import { verifyReplyTransform } from './assistant-verify';
import { CircuitBreaker, createResilientModel } from './resilient-model';
import { allowedDomains, buildTools, type ToolContext } from './tools';
import { AssistantToolsRepository } from './tools/assistant-tools.repository';

export const ASSISTANT_MODEL = Symbol('ASSISTANT_MODEL');

const HISTORY_MESSAGES = 20;
/** Model calls per question (tool rounds plus the final text step). */
const MAX_STEPS = 6;
const TIMEOUT_MS = 60_000;
const TITLE_CHARS = 80;
/** The only error text the client ever sees from the stream; the web maps it to its error state. */
export const CHOTU_UNAVAILABLE = 'CHOTU_UNAVAILABLE';

export function threadTitle(question: string): string {
  const text = question.trim().replace(/\s+/g, ' ');
  return text.length > TITLE_CHARS ? `${text.slice(0, TITLE_CHARS).trimEnd()}…` : text;
}

/**
 * The history window is the newest N messages, so it can begin with an answer whose question was
 * cut off. Models reject a conversation that opens on a model turn (Gemini: "function call turn
 * comes immediately after a user turn"), which made every later question in a long chat fail.
 * Drops the leading answers so the window always opens on a question.
 */
export function startAtQuestion<T extends { role: string }>(messages: T[]): T[] {
  const first = messages.findIndex((m) => m.role === 'user');
  return first <= 0 ? messages : messages.slice(first);
}

/**
 * How hard the model thinks about a question. Most are one lookup and answered fast at "low";
 * a comparison, a "why", or a question with two parts ("which dropped, and which dishes drove
 * it") needs several calls that depend on each other, so it gets more thinking.
 */
export function thinkingFor(question: string): 'low' | 'medium' {
  const text = question.toLowerCase();
  const twoParts = /\b(and|then|also)\s+(which|what|who|why|how|show|list)\b/.test(text);
  const reasoning =
    /\b(why|drove|driver|reason for|explain|compare|compared|versus|vs\.?|dropped|declined|fell|grew|increase[ds]?|improv\w+|trend)\b/.test(
      text,
    );
  return twoParts || reasoning ? 'medium' : 'low';
}

/** "Friday, 11 Dec 2026" in the restaurant zone. */
function todayLabel(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).formatToParts(now);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('weekday')}, ${get('day')} ${get('month')} ${get('year')}`;
}

function toUiMessage(message: StoredMessage): UIMessage {
  return { id: message.id, role: message.role, parts: message.parts as UIMessage['parts'] };
}

@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);
  private languageModel: LanguageModel | null | undefined;
  private fallbackModel: LanguageModel | null | undefined;
  /** How long one answer may take; overridable in tests. */
  timeoutMs = TIMEOUT_MS;
  /** Shared by every question, so one outage is skipped for everyone. */
  readonly breaker = new CircuitBreaker();

  constructor(
    private readonly prisma: PrismaService,
    private readonly threads: AssistantThreadsRepository,
    private readonly usage: AssistantUsageService,
    private readonly toolsRepository: AssistantToolsRepository,
    @Inject(ASSISTANT_MODEL) private readonly model: AssistantModel,
    private readonly misses: AssistantMissesRepository,
  ) {}

  private resolveModel(): LanguageModel | null {
    if (this.languageModel === undefined) this.languageModel = this.model.create();
    return this.languageModel;
  }

  private resolveFallback(): LanguageModel | null {
    if (this.fallbackModel === undefined)
      this.fallbackModel = this.model.fallback?.create() ?? null;
    return this.fallbackModel;
  }

  isAvailable(): boolean {
    return this.resolveModel() !== null;
  }

  usageSummary(actor: Actor): Promise<AssistantUsage> {
    return this.usage.summary(actor, this.isAvailable());
  }

  async listThreads(actor: Actor): Promise<AssistantThreadList> {
    const rows = await this.threads.list(actor.restaurantId, actor.userId);
    return {
      threads: rows.map((row) => ({
        id: row.id,
        title: row.title,
        lastMessageAt: row.lastMessageAt.toISOString(),
      })),
    };
  }

  private async ownThread(actor: Actor, id: string) {
    const thread = await this.threads.find(actor.restaurantId, id);
    if (!thread || thread.userId !== actor.userId) throw new NotFoundException('Chat not found');
    return thread;
  }

  async getThread(actor: Actor, id: string): Promise<AssistantThread> {
    const thread = await this.ownThread(actor, id);
    const messages = await this.threads.messages(actor.restaurantId, id);
    return {
      id: thread.id,
      title: thread.title,
      lastMessageAt: thread.lastMessageAt.toISOString(),
      board: thread.board,
      messages: messages.map(toUiMessage),
    };
  }

  async saveBoard(actor: Actor, id: string, board: AssistantBoard): Promise<void> {
    await this.ownThread(actor, id);
    const ids = [...new Set(board.map((item) => item.messageId))];
    if (ids.length !== board.length) throw new BadRequestException('A card appears twice');
    const found = await this.threads.countAssistantMessages(actor.restaurantId, id, ids);
    if (found !== ids.length) throw new BadRequestException('Unknown message on the board');
    await this.threads.saveBoard(actor.restaurantId, id, board);
  }

  /**
   * Answers one question as an AI SDK UI message stream. Quota, thread and history are settled
   * before streaming so those failures are plain JSON errors; after that, errors stay in-stream.
   */
  async chat(actor: Actor, body: AssistantChatRequest, res: ServerResponse): Promise<void> {
    const primary = this.resolveModel();
    if (!primary) {
      throw new HttpException(
        {
          message: 'Chotu is not available right now.',
          error: 'Service Unavailable',
          code: API_ERROR_CODES.AI_UNAVAILABLE,
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const reservation = await this.usage.reserve(actor, {
      provider: this.model.provider,
      model: this.model.modelId,
    });
    const startedAt = Date.now();
    const totals = {
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cachedInputTokens: 0,
      steps: 0,
      toolCalls: 0,
    };
    let threadId: string | null = body.threadId;

    let prepared;
    try {
      prepared = await this.prepare(actor, body);
      threadId = prepared.threadId;
    } catch (error) {
      await this.usage.finish(reservation.id, {
        ...totals,
        status: 'FAILED',
        model: this.model.modelId,
        threadId,
        messageId: null,
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }
    const { history, modelMessages, tools, system } = prepared;
    const question = body.message.parts[0]?.text ?? '';
    const thread = prepared.threadId;

    // One trace line per milestone, so a slow or silent model is visible in the API log.
    const tag = `Chotu ${reservation.id.slice(0, 8)}`;
    const since = (): string => `${Date.now() - startedAt}ms`;
    let stepStartedAt = Date.now();
    let firstOutput = false;
    this.logger.log(
      `${tag} question: thread=${thread} model=${this.model.provider}/${this.model.modelId} ` +
        `history=${history.length} tools=${Object.keys(tools).length} ` +
        `quota=${reservation.used}/${reservation.limit}`,
    );

    // The main model must start answering within firstByteMs, else the question moves to the
    // fallback; the client gets a transient status so it can say "trying a faster backup".
    let statusWriter: UIMessageStreamWriter | null = null;
    let fellBack = false;
    const fallback = this.resolveFallback();
    const resilient =
      fallback && this.model.fallback
        ? createResilientModel({
            primary: primary as LanguageModelV3,
            fallback: fallback as LanguageModelV3,
            firstByteMs: this.model.fallback.firstByteMs,
            breaker: this.breaker,
            onFallback: (reason) => {
              fellBack = true;
              this.logger.warn(
                `${tag} switching to ${this.model.fallback?.modelId} after ${since()}: ${reason}`,
              );
              statusWriter?.write({
                type: 'data-status',
                data: { fallback: true },
                transient: true,
              });
            },
          })
        : null;
    const model = resilient ?? primary;
    const usedModel = (): string => resilient?.usedModelId ?? this.model.modelId;

    const abort = new AbortController();
    // A timeout is a failure (free); the user leaving or pressing stop is an abort (counted).
    let errored = false;
    let timedOut = false;
    let clientGone = false;
    const timer = setTimeout(() => {
      timedOut = true;
      this.logger.warn(
        `${tag} timed out after ${this.timeoutMs / 1000}s at step ${totals.steps + 1} ` +
          `(${firstOutput ? 'model went quiet mid-answer' : 'no output from the model yet'})`,
      );
      abort.abort();
    }, this.timeoutMs);
    let finished = false;
    res.on('close', () => {
      if (finished) return;
      clientGone = true;
      this.logger.log(`${tag} client disconnected after ${since()}`);
      abort.abort();
    });

    const result = streamText({
      model,
      system,
      messages: modelMessages,
      tools,
      experimental_transform: verifyReplyTransform((issues, reply) =>
        this.logger.warn(
          `${tag} reply not shown, it did not match the data: ` +
            `${issues.map((i) => `${i.kind} ${i.detail}`).join('; ')} | reply: ${reply.slice(0, 300)}`,
        ),
      ),
      stopWhen: stepCountIs(MAX_STEPS),
      // The last step may not call a tool: a model that keeps querying would otherwise use every
      // step on tools and end with no text, saved as a blank COMPLETED answer.
      prepareStep: ({ stepNumber }) =>
        stepNumber >= MAX_STEPS - 1 ? { toolChoice: 'none' as const } : undefined,
      temperature: 0.2,
      // Thinking tokens count against this, so leave room for the answer.
      maxOutputTokens: 2048,
      // A retry of a stuck request only adds waiting; the fallback handles that.
      maxRetries: resilient ? 0 : 1,
      abortSignal: abort.signal,
      providerOptions: { google: { thinkingConfig: { thinkingLevel: thinkingFor(question) } } },
      onChunk: () => {
        if (firstOutput) return;
        firstOutput = true;
        this.logger.log(`${tag} first model output after ${since()}`);
      },
      onStepFinish: ({ usage, toolCalls, finishReason }) => {
        this.logger.log(
          `${tag} step ${totals.steps + 1} done in ${Date.now() - stepStartedAt}ms: ` +
            `finish=${finishReason} tools=[${toolCalls.map((c) => c.toolName).join(', ')}] ` +
            `tokens in=${usage.inputTokens ?? 0} out=${usage.outputTokens ?? 0}`,
        );
        stepStartedAt = Date.now();
        totals.inputTokens += usage.inputTokens ?? 0;
        totals.outputTokens += usage.outputTokens ?? 0;
        totals.reasoningTokens += usage.outputTokenDetails?.reasoningTokens ?? 0;
        totals.cachedInputTokens += usage.inputTokenDetails?.cacheReadTokens ?? 0;
        totals.steps += 1;
        totals.toolCalls += toolCalls.length;
      },
      onError: ({ error }) => {
        errored = true;
        this.logger.warn('Chotu stream failed', errorDiagnostics(error));
      },
    });

    const metadata: AssistantMessageMetadata = {
      threadId: thread,
      usage: { used: reservation.used, limit: reservation.limit },
    };
    const stream = createUIMessageStream({
      originalMessages: history,
      generateId: () => randomUUID(),
      execute: ({ writer }) => {
        statusWriter = writer as UIMessageStreamWriter;
        if (fellBack)
          writer.write({ type: 'data-status', data: { fallback: true }, transient: true });
        writer.merge(
          result.toUIMessageStream({
            sendStart: true,
            messageMetadata: ({ part }) => (part.type === 'start' ? metadata : undefined),
            onError: (error) => {
              errored = true;
              this.logger.warn('Chotu stream failed', errorDiagnostics(error));
              return CHOTU_UNAVAILABLE;
            },
          }),
        );
      },
      onError: (error) => {
        errored = true;
        this.logger.warn('Chotu stream failed', errorDiagnostics(error));
        return CHOTU_UNAVAILABLE;
      },
      onFinish: async ({ responseMessage, isAborted, outcome }) => {
        finished = true;
        clearTimeout(timer);
        // Our own timeout also surfaces as an SDK abort, so it is checked before isAborted.
        const status = clientGone
          ? 'ABORTED'
          : timedOut || errored || outcome.status === 'failed'
            ? 'FAILED'
            : isAborted || outcome.status === 'aborted' || abort.signal.aborted
              ? 'ABORTED'
              : 'COMPLETED';
        this.logger.log(
          `${tag} ${status} in ${since()}: model=${usedModel()} steps=${totals.steps} ` +
            `toolCalls=${totals.toolCalls} tokens in=${totals.inputTokens} out=${totals.outputTokens}`,
        );
        try {
          await this.threads.addMessage(actor.restaurantId, thread, {
            id: responseMessage.id,
            role: 'assistant',
            parts: responseMessage.parts,
            status,
          });
          await this.threads.touch(actor.restaurantId, thread, new Date());
          await this.usage.finish(reservation.id, {
            ...totals,
            status,
            model: usedModel(),
            threadId: thread,
            messageId: responseMessage.id,
            durationMs: Date.now() - startedAt,
          });
        } catch (error) {
          this.logger.error('Chotu answer not saved', errorDiagnostics(error));
        }
        // The miss log (questions Chotu couldn't answer well) never blocks or fails an answer.
        const misses = findMisses({ question, parts: responseMessage.parts, status, timedOut });
        if (misses.length) {
          this.logger.log(`${tag} miss: ${misses.map((m) => m.toolName ?? m.kind).join(', ')}`);
          await this.misses
            .record(
              {
                restaurantId: actor.restaurantId,
                userId: actor.userId,
                threadId: thread,
                messageId: responseMessage.id,
                question,
                model: usedModel(),
              },
              misses,
            )
            .catch((error: unknown) =>
              this.logger.warn('Chotu miss not logged', errorDiagnostics(error)),
            );
        }
      },
    });
    void pipeUIMessageStreamToResponse({ response: res, stream });
  }

  private async prepare(actor: Actor, body: AssistantChatRequest) {
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: actor.restaurantId },
      select: { name: true, timezone: true, currency: true },
    });
    const now = new Date();
    const question = body.message.parts[0]?.text ?? '';
    const thread = body.threadId
      ? await this.ownThread(actor, body.threadId)
      : await this.threads.create(actor.restaurantId, actor.userId, threadTitle(question), now);
    await this.threads.addMessage(actor.restaurantId, thread.id, {
      id: body.message.id,
      role: 'user',
      parts: body.message.parts,
      status: 'COMPLETED',
    });
    await this.threads.touch(actor.restaurantId, thread.id, now);

    const stored = await this.threads.messages(actor.restaurantId, thread.id, HISTORY_MESSAGES);
    // History ends at this question (a retry drops the answers after it) and skips failed answers.
    const end = stored.findIndex((m) => m.id === body.message.id);
    const history = startAtQuestion(
      (end >= 0 ? stored.slice(0, end + 1) : stored)
        .filter((m) => m.status !== 'FAILED')
        .map(toUiMessage),
    );
    const todayIso = usageDay(now, restaurant.timezone).toISOString().slice(0, 10);
    const ctx: ToolContext = {
      actor,
      timezone: restaurant.timezone,
      today: todayIso,
      repo: this.toolsRepository,
    };
    // Every tool converts history, so old results reach the model as summaries even if a
    // permission was since revoked; only allowed tools can be called.
    const modelMessages = await convertToModelMessages(history, {
      tools: buildTools(ctx, { all: true }),
      ignoreIncompleteToolCalls: true,
    });
    const system = buildSystemPrompt({
      restaurantName: restaurant.name,
      today: todayLabel(now, restaurant.timezone),
      todayIso,
      timezone: restaurant.timezone,
      currency: restaurant.currency,
      domains: allowedDomains(actor),
    });
    return { threadId: thread.id, history, modelMessages, tools: buildTools(ctx), system };
  }
}
