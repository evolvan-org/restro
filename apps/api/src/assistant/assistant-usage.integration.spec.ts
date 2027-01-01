import type { ConfigService } from '@nestjs/config';

import type { Actor } from '../common/auth/authenticated-request';
import { PrismaService } from '../common/database/prisma.service';
import { AssistantUsageService, nextLocalMidnight } from './assistant-usage.service';

const databaseUrl = process.env.RESERVATION_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

describe('nextLocalMidnight', () => {
  it('returns the next midnight in the restaurant timezone', () => {
    // 22:00 IST on 11 Dec → midnight IST on 12 Dec = 18:30 UTC on 11 Dec.
    expect(
      nextLocalMidnight(new Date('2026-12-11T16:30:00.000Z'), 'Asia/Kolkata').toISOString(),
    ).toBe('2026-12-11T18:30:00.000Z');
    // 00:10 IST on 12 Dec is already the next day.
    expect(
      nextLocalMidnight(new Date('2026-12-11T18:40:00.000Z'), 'Asia/Kolkata').toISOString(),
    ).toBe('2026-12-12T18:30:00.000Z');
  });
});

describeWithPostgres('AssistantUsageService in PostgreSQL', () => {
  const prisma = new PrismaService({ datasourceUrl: databaseUrl });
  const LIMIT = 100;
  const config = { get: () => LIMIT } as unknown as ConfigService;
  let usage: AssistantUsageService;
  let actor: Actor;
  let clock: Date;
  const run = { provider: 'fake', model: 'mock' };

  beforeEach(async () => {
    usage = new AssistantUsageService(prisma, config);
    clock = new Date('2026-12-11T10:00:00.000Z'); // 15:30 IST
    jest.spyOn(usage, 'now').mockImplementation(() => clock);
    const { id: restaurantId } = await prisma.restaurant.create({
      data: { name: 'REST-156 usage', timezone: 'Asia/Kolkata' },
    });
    const role = await prisma.role.create({ data: { restaurantId, name: 'Owner', isOwner: true } });
    const user = await prisma.user.create({
      data: { restaurantId, roleId: role.id, name: 'Owner', email: `${restaurantId}@example.test` },
    });
    actor = {
      restaurantId,
      userId: user.id,
      roleId: role.id,
      role: 'Owner',
      isOwner: true,
      permissions: [],
      emailVerifiedAt: null,
      features: [],
      subscription: null,
    };
  });

  afterEach(async () => {
    const restaurantId = actor?.restaurantId;
    if (!restaurantId) return;
    await prisma.$transaction([
      prisma.aiUsageEvent.deleteMany({ where: { restaurantId } }),
      prisma.user.deleteMany({ where: { restaurantId } }),
      prisma.role.deleteMany({ where: { restaurantId } }),
      prisma.restaurant.delete({ where: { id: restaurantId } }),
    ]);
  });

  afterAll(() => prisma.$disconnect());

  async function seed(count: number, status: 'COMPLETED' | 'FAILED' = 'COMPLETED'): Promise<void> {
    await prisma.aiUsageEvent.createMany({
      data: Array.from({ length: count }, () => ({
        restaurantId: actor.restaurantId,
        userId: actor.userId,
        feature: 'ASSISTANT' as const,
        provider: 'fake',
        model: 'mock',
        status,
        localDay: new Date('2026-12-11T00:00:00.000Z'),
      })),
    });
  }

  it('lets the 100th question through and refuses the 101st with AI_QUOTA_EXCEEDED', async () => {
    await seed(99);
    await expect(usage.reserve(actor, run)).resolves.toMatchObject({ used: 100, limit: LIMIT });
    await expect(usage.reserve(actor, run)).rejects.toMatchObject({
      status: 429,
      response: { code: 'AI_QUOTA_EXCEEDED', limit: LIMIT, used: LIMIT },
    });
  });

  it('does not count FAILED questions', async () => {
    await seed(99);
    await seed(20, 'FAILED');
    await expect(usage.reserve(actor, run)).resolves.toMatchObject({ used: 100 });
  });

  it('lets exactly one of two concurrent reservations at 99 through', async () => {
    await seed(99);
    const results = await Promise.allSettled([
      usage.reserve(actor, run),
      usage.reserve(actor, run),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  it('resets at the restaurant midnight', async () => {
    await seed(100);
    clock = new Date('2026-12-11T18:29:00.000Z'); // 23:59 IST, same day
    await expect(usage.reserve(actor, run)).rejects.toMatchObject({ status: 429 });
    clock = new Date('2026-12-11T18:31:00.000Z'); // 00:01 IST, next day
    await expect(usage.reserve(actor, run)).resolves.toMatchObject({ used: 1 });
    await expect(usage.summary(actor, true)).resolves.toEqual({
      enabled: true,
      used: 1,
      limit: LIMIT,
      resetsAt: '2026-12-12T18:30:00.000Z',
    });
  });

  it('finishes an event exactly once', async () => {
    const { id } = await usage.reserve(actor, run);
    const result = {
      status: 'COMPLETED' as const,
      model: 'mock',
      threadId: null,
      messageId: null,
      inputTokens: 10,
      outputTokens: 2,
      reasoningTokens: 1,
      cachedInputTokens: 0,
      steps: 1,
      toolCalls: 0,
      durationMs: 5,
    };
    await usage.finish(id, result);
    await usage.finish(id, { ...result, status: 'FAILED', inputTokens: 999 });
    await expect(prisma.aiUsageEvent.findUniqueOrThrow({ where: { id } })).resolves.toMatchObject({
      status: 'COMPLETED',
      inputTokens: 10,
    });
  });
});
