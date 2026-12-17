import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { LanguageModelV3StreamPart } from '@ai-sdk/provider';
import { type ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { AssistantChatRequest } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { MockLanguageModelV3 } from 'ai/test';

import type { Actor } from '../common/auth/authenticated-request';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { PrismaService } from '../common/database/prisma.service';
import { AssistantController } from './assistant.controller';
import { AssistantService, threadTitle } from './assistant.service';
import { AssistantMissesRepository } from './assistant-misses';
import type { AssistantModel } from './assistant-model';
import { AssistantThreadsRepository } from './assistant-threads.repository';
import { AssistantUsageService } from './assistant-usage.service';
import { abortableStream } from './fake-assistant.model';
import { type SeededRestaurant, seedRestaurant } from './testing/assistant-seed';
import { AssistantToolsRepository } from './tools/assistant-tools.repository';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

const STEP_USAGE = {
  inputTokens: { total: 1000, noCache: 900, cacheRead: 100, cacheWrite: 0 },
  outputTokens: { total: 50, text: 45, reasoning: 5 },
};

function toolStep(): LanguageModelV3StreamPart[] {
  return [
    { type: 'stream-start', warnings: [] },
    {
      type: 'tool-call',
      toolCallId: 'call-1',
      toolName: 'stock',
      input: JSON.stringify({}),
    },
    { type: 'finish', usage: STEP_USAGE, finishReason: { unified: 'tool-calls', raw: undefined } },
  ];
}

function textStep(words: number): LanguageModelV3StreamPart[] {
  return [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 't' },
    ...Array.from({ length: words }, (): LanguageModelV3StreamPart => ({
      type: 'text-delta',
      id: 't',
      delta: 'stock ',
    })),
    { type: 'text-end', id: 't' },
    { type: 'finish', usage: STEP_USAGE, finishReason: { unified: 'stop', raw: undefined } },
  ];
}

function scriptedModel(steps: LanguageModelV3StreamPart[][], chunkDelayInMs = 0): AssistantModel {
  let call = 0;
  return {
    provider: 'fake',
    modelId: 'scripted',
    create: () =>
      new MockLanguageModelV3({
        doStream: (options) => {
          const chunks = steps[call++] ?? [];
          return Promise.resolve({
            stream: abortableStream(chunks, chunkDelayInMs, options.abortSignal),
          });
        },
      }),
  };
}

describe('threadTitle', () => {
  it('trims long questions to 80 characters with an ellipsis', () => {
    expect(threadTitle('  how   much? ')).toBe('how much?');
    const long = 'a'.repeat(100);
    expect(threadTitle(long)).toBe(`${'a'.repeat(80)}…`);
  });
});

describe('assistant routes', () => {
  const guard = new PermissionsGuard(new Reflector());
  const routes = ['chat', 'threads', 'thread', 'board', 'usage'] as const;
  const context = (handler: string, actor: Partial<Actor>): ExecutionContext =>
    ({
      getHandler: () =>
        (AssistantController.prototype as unknown as Record<string, unknown>)[handler],
      getClass: () => AssistantController,
      switchToHttp: () => ({ getRequest: () => ({ actor }) }),
    }) as unknown as ExecutionContext;

  it.each(routes)('%s needs assistant:use', async (route) => {
    const without = { isOwner: false, permissions: [Permission.REPORT_READ] };
    await expect(guard.canActivate(context(route, without))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const withIt = { isOwner: false, permissions: [Permission.ASSISTANT_USE] };
    await expect(guard.canActivate(context(route, withIt))).resolves.toBe(true);
  });
});

describeWithPostgres('AssistantService in PostgreSQL', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const config = { get: () => 100 } as unknown as ConfigService;
  const threads = new AssistantThreadsRepository(prisma);
  let seed: SeededRestaurant;
  let server: Server;
  let url: string;
  let service: AssistantService;
  let pending: { actor: Actor; body: AssistantChatRequest } | null = null;

  const build = (model: AssistantModel): AssistantService =>
    new AssistantService(
      prisma,
      threads,
      new AssistantUsageService(prisma, config),
      new AssistantToolsRepository(prisma),
      model,
      new AssistantMissesRepository(prisma),
    );

  beforeAll(async () => {
    server = createServer((_req, res) => {
      const call = pending!;
      service.chat(call.actor, call.body, res).catch((error: { getStatus?: () => number }) => {
        res.statusCode = error.getStatus?.() ?? 500;
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    seed = await seedRestaurant(prisma);
  });

  afterEach(async () => {
    await seed?.cleanup();
  });

  const question = (text: string, threadId: string | null = null): AssistantChatRequest => ({
    threadId,
    message: { id: randomUUID(), role: 'user', parts: [{ type: 'text', text }] },
  });

  async function ask(
    body: AssistantChatRequest,
    actor: Actor = seed.actor,
    signal?: AbortSignal,
  ): Promise<Response> {
    pending = { actor, body };
    return fetch(url, { method: 'POST', signal });
  }

  async function waitForMiss() {
    for (let i = 0; i < 100; i++) {
      const miss = await prisma.assistantMiss.findFirst({
        where: { restaurantId: seed.actor.restaurantId },
      });
      if (miss) return miss;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('miss never logged');
  }

  async function finishedEvent() {
    for (let i = 0; i < 100; i++) {
      const event = await prisma.aiUsageEvent.findFirst({
        where: { restaurantId: seed.actor.restaurantId, finishedAt: { not: null } },
      });
      if (event) return event;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('usage event never finished');
  }

  it('creates the thread, saves both messages and records summed usage', async () => {
    service = build(scriptedModel([toolStep(), textStep(3)]));
    const long = `Which stock items are low ${'please '.repeat(20)}`;
    const body = question(long);
    const response = await ask(body);
    expect(response.status).toBe(200);
    const stream = await response.text();
    expect(stream).toContain('"type":"tool-output-available"');
    expect(stream).not.toContain('"summary"' + ':{"error"');

    const event = await finishedEvent();
    const thread = await prisma.assistantThread.findFirstOrThrow({
      where: { restaurantId: seed.actor.restaurantId },
    });
    expect(thread.title).toBe(threadTitle(long));
    expect(thread.title.endsWith('…')).toBe(true);
    const messages = await prisma.assistantMessage.findMany({
      where: { threadId: thread.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(messages.map((m) => m.role)).toEqual(['USER', 'ASSISTANT']);
    expect(messages[0]?.id).toBe(body.message.id);
    expect(event).toMatchObject({
      status: 'COMPLETED',
      threadId: thread.id,
      messageId: messages[1]?.id,
      inputTokens: 2000,
      outputTokens: 100,
      reasoningTokens: 10,
      cachedInputTokens: 200,
      steps: 2,
      toolCalls: 1,
    });
  });

  it('records an aborted answer with the tokens used so far', async () => {
    service = build(scriptedModel([toolStep(), textStep(200)], 10));
    const controller = new AbortController();
    const response = await ask(question('stock please'), seed.actor, controller.signal);
    const reader = response.body!.getReader();
    let seen = '';
    // Reply text is held until it has been checked against the data, so the stop comes once the
    // tool result has streamed, while the model is still writing the answer.
    while (!seen.includes('tool-output-available')) {
      const { value } = await reader.read();
      seen += new TextDecoder().decode(value);
    }
    controller.abort();
    const event = await finishedEvent();
    expect(event.status).toBe('ABORTED');
    expect(event.steps).toBe(1);
    expect(event.inputTokens).toBe(1000);
  });

  it('fails a silent model at the timeout and does not spend the question', async () => {
    // A model that sends nothing until it is aborted, like an overloaded provider.
    const silent: AssistantModel = {
      provider: 'fake',
      modelId: 'silent',
      create: () =>
        new MockLanguageModelV3({
          doStream: (options) =>
            Promise.resolve({
              stream: new ReadableStream<LanguageModelV3StreamPart>({
                start(controller) {
                  options.abortSignal?.addEventListener('abort', () =>
                    controller.error(new DOMException('Aborted', 'AbortError')),
                  );
                },
              }),
            }),
        }),
    };
    service = build(silent);
    service.timeoutMs = 200;
    const text = await (await ask(question('which dish is voided most?'))).text();
    expect(text).toContain('"type":"abort"');
    const event = await finishedEvent();
    expect(event.status).toBe('FAILED');
    await expect(service.usageSummary(seed.actor)).resolves.toMatchObject({ used: 0 });
    const miss = await waitForMiss();
    expect(miss).toMatchObject({ kind: 'TIMEOUT', question: 'which dish is voided most?' });
  });

  it('answers from the fallback when the main model is silent, and records that model', async () => {
    const silentPrimary = new MockLanguageModelV3({
      modelId: 'slow-main',
      doStream: (options) =>
        Promise.resolve({
          stream: new ReadableStream<LanguageModelV3StreamPart>({
            start(controller) {
              options.abortSignal?.addEventListener('abort', () =>
                controller.error(new DOMException('Aborted', 'AbortError')),
              );
            },
          }),
        }),
    });
    const backup = scriptedModel([textStep(3)]);
    service = build({
      provider: 'fake',
      modelId: 'slow-main',
      create: () => silentPrimary,
      fallback: { modelId: 'scripted', firstByteMs: 100, create: backup.create },
    });
    const text = await (await ask(question('how much did we waste?'))).text();
    expect(text).toContain('"type":"data-status"');
    expect(text).toContain('"type":"text-delta"');
    const event = await finishedEvent();
    expect(event.status).toBe('COMPLETED');
    // The id the answering model reports (the scripted mock keeps the SDK's default).
    expect(event.model).toBe('mock-model-id');
  });

  it('logs a tool error in the miss log, without the guest filter', async () => {
    const badCall: LanguageModelV3StreamPart[] = [
      { type: 'stream-start', warnings: [] },
      {
        type: 'tool-call',
        toolCallId: 'call-1',
        toolName: 'reservations',
        input: JSON.stringify({
          from: '2020-01-01',
          to: '2026-12-11',
          filters: { guest: '9876543321' },
        }),
      },
      {
        type: 'finish',
        usage: STEP_USAGE,
        finishReason: { unified: 'tool-calls', raw: undefined },
      },
    ];
    service = build(scriptedModel([badCall, textStep(2)]));
    await (await ask(question('bookings by 9876543321 since 2020?'))).text();
    const miss = await waitForMiss();
    expect(miss).toMatchObject({ kind: 'TOOL_ERROR', toolName: 'reservations' });
    expect(miss.detail).toMatchObject({
      input: { filters: { guest: '[guest]' } },
      result: { error: 'RANGE_TOO_LONG' },
    });
    expect(JSON.stringify(miss)).not.toMatch(/987654|43321/);
  });

  it("returns 404 for another user's thread and does not spend a question", async () => {
    service = build(scriptedModel([textStep(1)]));
    await (await ask(question('hello'))).text();
    await finishedEvent();
    const thread = await prisma.assistantThread.findFirstOrThrow({
      where: { restaurantId: seed.actor.restaurantId },
    });
    const other = await prisma.user.create({
      data: {
        restaurantId: seed.actor.restaurantId,
        roleId: seed.actor.roleId,
        name: 'Other',
        email: `${randomUUID()}@example.test`,
      },
    });
    const response = await ask(question('hi', thread.id), { ...seed.actor, userId: other.id });
    expect(response.status).toBe(404);
    const events = await prisma.aiUsageEvent.findMany({
      where: { restaurantId: seed.actor.restaurantId, userId: other.id },
    });
    expect(events.map((e) => e.status)).toEqual(['FAILED']);
  });

  it('rejects board items that are not answers in the thread', async () => {
    service = build(scriptedModel([textStep(1)]));
    const body = question('hello');
    await (await ask(body)).text();
    const event = await finishedEvent();
    const thread = await prisma.assistantThread.findFirstOrThrow({
      where: { restaurantId: seed.actor.restaurantId },
    });
    await expect(
      service.saveBoard(seed.actor, thread.id, [{ messageId: body.message.id, pinned: false }]),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.saveBoard(seed.actor, thread.id, [{ messageId: randomUUID(), pinned: true }]),
    ).rejects.toMatchObject({ status: 400 });
    await service.saveBoard(seed.actor, thread.id, [{ messageId: event.messageId!, pinned: true }]);
    await expect(service.getThread(seed.actor, thread.id)).resolves.toMatchObject({
      board: [{ messageId: event.messageId, pinned: true }],
    });
  });

  it('reports Chotu unavailable without a model', async () => {
    service = build({ provider: 'gemini', modelId: 'x', create: () => null });
    expect((await ask(question('hello'))).status).toBe(503);
    await expect(service.usageSummary(seed.actor)).resolves.toMatchObject({ enabled: false });
  });
});
