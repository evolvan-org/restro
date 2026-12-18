import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { AssistantMissKind, Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';
import { errorDiagnostics } from '../common/logging/error-diagnostics';

const RETENTION_DAYS = 90;
const SWEEP_INTERVAL_MS = 6 * 60 * 60_000;
/** Questions that look like they need data; a miss of kind NO_TOOL is only logged for these. */
const DATA_QUESTION =
  /\b(how (many|much)|which|what|who|when|kitn[aei]|kaun|kab|top|most|least|total|sales?|revenue|bills?|void|wast|stock|book|reserv|dish|item|tables?|guests?|covers?|discount|cancel|payment|tips?|loss)/i;

export type AssistantMiss = {
  kind: AssistantMissKind;
  toolName?: string;
  detail?: Record<string, unknown>;
};

/** Long digit runs (phone numbers) never reach the miss log. */
export function maskDigits(text: string): string {
  return text.replace(/\+?\d[\d\s-]{5,}\d/g, (run) => `${run.replace(/\D/g, '').slice(0, 2)}xxxx`);
}

/** Tool input without the guest filter (a name or phone digits). */
function safeInput(input: unknown): unknown {
  if (!input || typeof input !== 'object') return input;
  const copy = { ...(input as Record<string, unknown>) };
  const filters = copy.filters;
  if (filters && typeof filters === 'object' && 'guest' in filters) {
    copy.filters = { ...(filters as Record<string, unknown>), guest: '[guest]' };
  }
  return copy;
}

type ToolPart = {
  type: string;
  state?: string;
  input?: unknown;
  output?: { summary?: Record<string, unknown> };
  errorText?: string;
};

/**
 * What went wrong with one answer (REST-156 addendum): each tool call that returned an error, a
 * data question answered without any tool, or a failed / timed-out answer.
 */
export function findMisses(options: {
  question: string;
  parts: readonly unknown[];
  status: 'COMPLETED' | 'FAILED' | 'ABORTED';
  timedOut: boolean;
}): AssistantMiss[] {
  const misses: AssistantMiss[] = [];
  const tools = (options.parts as ToolPart[]).filter((part) => part.type.startsWith('tool-'));
  for (const part of tools) {
    const toolName = part.type.slice('tool-'.length);
    const error = part.output?.summary?.error;
    if (part.state === 'output-error' || typeof error === 'string') {
      misses.push({
        kind: 'TOOL_ERROR',
        toolName,
        detail: {
          input: safeInput(part.input),
          ...(typeof error === 'string' ? { result: part.output?.summary } : {}),
          ...(part.errorText ? { errorText: part.errorText.slice(0, 300) } : {}),
        },
      });
    }
  }
  if (options.status === 'FAILED') {
    misses.push({
      kind: options.timedOut ? 'TIMEOUT' : 'FAILED',
      detail: { toolCalls: tools.length },
    });
  } else if (
    options.status === 'COMPLETED' &&
    !tools.length &&
    DATA_QUESTION.test(options.question)
  ) {
    misses.push({ kind: 'NO_TOOL' });
  }
  return misses;
}

@Injectable()
export class AssistantMissesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    base: {
      restaurantId: string;
      userId: string;
      threadId: string | null;
      messageId: string | null;
      question: string;
      model: string;
    },
    misses: readonly AssistantMiss[],
  ): Promise<void> {
    if (!misses.length) return;
    await this.prisma.assistantMiss.createMany({
      data: misses.map((miss) => ({
        ...base,
        question: maskDigits(base.question).slice(0, 500),
        kind: miss.kind,
        toolName: miss.toolName ?? null,
        detail: (miss.detail ?? undefined) as Prisma.InputJsonValue | undefined,
      })),
    });
  }

  async sweep(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60_000);
    const { count } = await this.prisma.assistantMiss.deleteMany({
      where: { createdAt: { lt: before } },
    });
    return count;
  }
}

/** Deletes miss-log rows older than 90 days. */
@Injectable()
export class AssistantMissesSweeper implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AssistantMissesSweeper.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly misses: AssistantMissesRepository) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
    void this.sweep();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(): Promise<number> {
    try {
      const deleted = await this.misses.sweep();
      if (deleted) this.logger.log(`Deleted ${deleted} Chotu miss-log row(s) older than 90 days`);
      return deleted;
    } catch (error) {
      this.logger.warn('Chotu miss-log sweep failed', errorDiagnostics(error));
      return 0;
    }
  }
}
