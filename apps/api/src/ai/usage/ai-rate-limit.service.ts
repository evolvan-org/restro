import { Injectable } from '@nestjs/common';

import { RateLimitService } from '../../common/rate-limit/rate-limit.service';

/**
 * Burst limits per minute for everything that can make (or lead to) a model call. The window is a
 * fixed clock minute, so up to twice the limit can pass across a boundary; accepted, since the daily
 * quotas still bound the spend.
 */
export const AI_BURST_LIMITS = {
  'menu-scan': { user: 5, restaurant: 10 },
  'invoice-scan': { user: 5, restaurant: 10 },
  'recipe-draft': { user: 5, restaurant: 10 },
  retake: { user: 10, restaurant: 20 },
  'realtime-auth': { user: 30, restaurant: 120 },
  'loss-analyze': { user: 5, restaurant: 10 },
  'loss-retry-summary': { user: 5, restaurant: 10 },
  'loss-retry-narrative': { user: 5, restaurant: 10 },
} as const;

export type AiOperation = keyof typeof AI_BURST_LIMITS;

/** Re-reads allowed per scan per day (two for every page of the largest scan). */
export const AI_RETAKES_PER_SCAN_PER_DAY = 16;

@Injectable()
export class AiRateLimitService {
  constructor(private readonly rateLimit: RateLimitService) {}

  /** Throws 429 when this person, or their restaurant, is calling too fast. */
  async consume(
    actor: { userId: string; restaurantId: string },
    operation: AiOperation,
  ): Promise<void> {
    const limits = AI_BURST_LIMITS[operation];
    await this.rateLimit.consume(
      'AI_USER_MINUTE',
      `${operation}:${actor.userId}`,
      limits.user,
      60_000,
    );
    await this.rateLimit.consume(
      'AI_RESTAURANT_MINUTE',
      `${operation}:${actor.restaurantId}`,
      limits.restaurant,
      60_000,
    );
  }

  async consumeRetake(jobId: string): Promise<void> {
    await this.rateLimit.consume(
      'AI_RETAKE_DAY',
      jobId,
      AI_RETAKES_PER_SCAN_PER_DAY,
      24 * 60 * 60_000,
    );
  }
}
