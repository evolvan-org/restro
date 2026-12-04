import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';

const demoRequestSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  restaurantName: true,
  city: true,
  outletCount: true,
  message: true,
  createdAt: true,
} satisfies Prisma.DemoRequestSelect;

export type DemoRequestRecord = Prisma.DemoRequestGetPayload<{ select: typeof demoRequestSelect }>;

@Injectable()
export class DemoRequestsRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(data: Prisma.DemoRequestCreateInput): Promise<DemoRequestRecord> {
    return this.prisma.demoRequest.create({ data, select: demoRequestSelect });
  }

  async markNotified(id: string, at: Date): Promise<void> {
    await this.prisma.demoRequest.update({ where: { id }, data: { notifiedAt: at } });
  }
}
