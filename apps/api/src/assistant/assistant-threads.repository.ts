import { Injectable } from '@nestjs/common';
import type { AssistantBoard } from '@rms/api-contract';
import type { AssistantMessageStatus, Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';

export type StoredMessage = {
  id: string;
  role: 'user' | 'assistant';
  parts: unknown[];
  status: AssistantMessageStatus;
};

export type ThreadRow = {
  id: string;
  userId: string;
  title: string;
  board: AssistantBoard;
  lastMessageAt: Date;
};

const THREAD_SELECT = {
  id: true,
  userId: true,
  title: true,
  board: true,
  lastMessageAt: true,
} satisfies Prisma.AssistantThreadSelect;

/** Chotu threads and messages. Every query is scoped by restaurant; ownership is checked by callers. */
@Injectable()
export class AssistantThreadsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(restaurantId: string, userId: string, title: string, at: Date): Promise<ThreadRow> {
    const row = await this.prisma.assistantThread.create({
      data: { restaurantId, userId, title, lastMessageAt: at },
      select: THREAD_SELECT,
    });
    return { ...row, board: row.board as AssistantBoard };
  }

  async find(restaurantId: string, id: string): Promise<ThreadRow | null> {
    const row = await this.prisma.assistantThread.findFirst({
      where: { id, restaurantId },
      select: THREAD_SELECT,
    });
    return row && { ...row, board: row.board as AssistantBoard };
  }

  list(
    restaurantId: string,
    userId: string,
  ): Promise<{ id: string; title: string; lastMessageAt: Date }[]> {
    return this.prisma.assistantThread.findMany({
      where: { restaurantId, userId },
      orderBy: { lastMessageAt: 'desc' },
      take: 50,
      select: { id: true, title: true, lastMessageAt: true },
    });
  }

  async addMessage(restaurantId: string, threadId: string, message: StoredMessage): Promise<void> {
    // A retry re-sends the same user message id; keep the first copy.
    await this.prisma.assistantMessage.createMany({
      data: [
        {
          id: message.id,
          threadId,
          restaurantId,
          role: message.role === 'user' ? 'USER' : 'ASSISTANT',
          parts: message.parts as Prisma.InputJsonValue,
          status: message.status,
        },
      ],
      skipDuplicates: true,
    });
  }

  async touch(restaurantId: string, threadId: string, at: Date): Promise<void> {
    await this.prisma.assistantThread.updateMany({
      where: { id: threadId, restaurantId },
      data: { lastMessageAt: at },
    });
  }

  /** Messages oldest first; `last` keeps only the newest N. */
  async messages(restaurantId: string, threadId: string, last?: number): Promise<StoredMessage[]> {
    const rows = await this.prisma.assistantMessage.findMany({
      where: { threadId, restaurantId },
      orderBy: { createdAt: last ? 'desc' : 'asc' },
      take: last,
      select: { id: true, role: true, parts: true, status: true },
    });
    const ordered = last ? rows.reverse() : rows;
    return ordered.map((row) => ({
      id: row.id,
      role: row.role === 'USER' ? 'user' : 'assistant',
      parts: Array.isArray(row.parts) ? (row.parts as unknown[]) : [],
      status: row.status,
    }));
  }

  /** How many of these ids are ASSISTANT messages of the thread. */
  countAssistantMessages(restaurantId: string, threadId: string, ids: string[]): Promise<number> {
    return this.prisma.assistantMessage.count({
      where: { id: { in: ids }, threadId, restaurantId, role: 'ASSISTANT' },
    });
  }

  async saveBoard(restaurantId: string, threadId: string, board: AssistantBoard): Promise<void> {
    await this.prisma.assistantThread.updateMany({
      where: { id: threadId, restaurantId },
      data: { board: board as Prisma.InputJsonValue },
    });
  }
}
