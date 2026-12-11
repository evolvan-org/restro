import { Injectable } from '@nestjs/common';
import type { RestaurantRazorpayCredential } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';

@Injectable()
export class RazorpaySettingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findCurrent(restaurantId: string): Promise<RestaurantRazorpayCredential | null> {
    return this.prisma.restaurantRazorpayCredential.findFirst({
      where: { restaurantId, isCurrent: true },
    });
  }

  findVersion(restaurantId: string, id: string): Promise<RestaurantRazorpayCredential | null> {
    return this.prisma.restaurantRazorpayCredential.findUnique({
      where: { restaurantId_id: { restaurantId, id } },
    });
  }

  update(
    restaurantId: string,
    enabled: boolean,
    credentials?: Pick<RestaurantRazorpayCredential, 'id' | 'keyId' | 'encryptedSecrets'>,
  ): Promise<RestaurantRazorpayCredential | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${restaurantId}::uuid FOR UPDATE`;
      const current = await tx.restaurantRazorpayCredential.findFirst({
        where: { restaurantId, isCurrent: true },
      });
      if (!credentials) {
        return current
          ? tx.restaurantRazorpayCredential.update({ where: { id: current.id }, data: { enabled } })
          : null;
      }
      if (current) {
        await tx.restaurantRazorpayCredential.update({
          where: { id: current.id },
          data: { isCurrent: false, enabled: false },
        });
      }
      return tx.restaurantRazorpayCredential.create({
        data: { ...credentials, restaurantId, enabled },
      });
    });
  }
}
