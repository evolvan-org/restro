import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { API_ERROR_CODES, type AssistantUsage } from '@rms/api-contract';
import type { AiUsageStatus } from '@rms/db';

import { usageDay } from '../ai/usage/ai-quota.service';
import type { Actor } from '../common/auth/authenticated-request';
import { PrismaService } from '../common/database/prisma.service';

/** Statuses that spend a question. FAILED (provider error) is free, so a retry costs nothing. */
const COUNTED: AiUsageStatus[] = ['PENDING', 'COMPLETED', 'ABORTED'];

export type UsageTotals = {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedInputTokens: number;
  steps: number;
  toolCalls: number;
};

export type FinishUsage = UsageTotals & {
  status: Exclude<AiUsageStatus, 'PENDING'>;
  model: string;
  threadId: string | null;
  messageId: string | null;
  durationMs: number;
};

export type Reservation = { id: string; used: number; limit: number };

/** Minutes the zone is ahead of UTC at `at`. */
function zoneOffsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** The instant of the next restaurant-local midnight after `now`. */
export function nextLocalMidnight(now: Date, timeZone: string): Date {
  const today = usageDay(now, timeZone);
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60_000);
  let offset: number;
  try {
    offset = zoneOffsetMinutes(tomorrow, timeZone);
  } catch {
    offset = 0;
  }
  return new Date(tomorrow.getTime() - offset * 60_000);
}

/**
 * Chotu's daily question limit per restaurant and the append-only `ai_usage_events` log.
 * Reserving takes a per-restaurant advisory lock, so concurrent questions can't overshoot.
 */
@Injectable()
export class AssistantUsageService {
  readonly limit: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.limit = config.get<number>('AI_DAILY_ASSISTANT_QUESTIONS') ?? 100;
  }

  /** Overridable clock (tests). */
  now(): Date {
    return new Date();
  }

  private async timezone(restaurantId: string): Promise<string> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { timezone: true },
    });
    return restaurant?.timezone ?? 'Asia/Kolkata';
  }

  async reserve(actor: Actor, run: { provider: string; model: string }): Promise<Reservation> {
    const localDay = usageDay(this.now(), await this.timezone(actor.restaurantId));
    const limit = this.limit;
    return this.prisma.$transaction(async (tx) => {
      const lockKey = `${actor.restaurantId}:assistant`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const used = await tx.aiUsageEvent.count({
        where: {
          restaurantId: actor.restaurantId,
          feature: 'ASSISTANT',
          localDay,
          status: { in: COUNTED },
        },
      });
      if (used >= limit) {
        throw new HttpException(
          {
            message: `You've used today's ${limit} questions. Chotu is back at midnight.`,
            error: 'Too Many Requests',
            code: API_ERROR_CODES.AI_QUOTA_EXCEEDED,
            limit,
            used,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const event = await tx.aiUsageEvent.create({
        data: {
          restaurantId: actor.restaurantId,
          userId: actor.userId,
          feature: 'ASSISTANT',
          provider: run.provider,
          model: run.model,
          localDay,
        },
        select: { id: true },
      });
      return { id: event.id, used: used + 1, limit };
    });
  }

  /** One update per event: rows never change after `finishedAt` is set. */
  async finish(id: string, result: FinishUsage): Promise<void> {
    await this.prisma.aiUsageEvent.updateMany({
      where: { id, finishedAt: null },
      data: {
        status: result.status,
        model: result.model,
        threadId: result.threadId,
        messageId: result.messageId,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        reasoningTokens: result.reasoningTokens,
        cachedInputTokens: result.cachedInputTokens,
        steps: result.steps,
        toolCalls: result.toolCalls,
        durationMs: result.durationMs,
        finishedAt: this.now(),
      },
    });
  }

  async summary(actor: Actor, enabled: boolean): Promise<AssistantUsage> {
    const now = this.now();
    const timezone = await this.timezone(actor.restaurantId);
    const used = await this.prisma.aiUsageEvent.count({
      where: {
        restaurantId: actor.restaurantId,
        feature: 'ASSISTANT',
        localDay: usageDay(now, timezone),
        status: { in: COUNTED },
      },
    });
    return {
      enabled,
      used,
      limit: this.limit,
      resetsAt: nextLocalMidnight(now, timezone).toISOString(),
    };
  }
}
