import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type RazorpayPaymentMode,
  type RestaurantRazorpayCredential,
  type RestaurantRazorpayRouteAccount,
} from '@rms/db';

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

  async findMode(restaurantId: string): Promise<RazorpayPaymentMode> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { razorpayPaymentMode: true },
    });
    return restaurant?.razorpayPaymentMode ?? 'OWN_ACCOUNT';
  }

  async setMode(restaurantId: string, mode: RazorpayPaymentMode): Promise<void> {
    await this.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { razorpayPaymentMode: mode },
    });
  }

  findRouteAccount(restaurantId: string): Promise<RestaurantRazorpayRouteAccount | null> {
    return this.prisma.restaurantRazorpayRouteAccount.findUnique({ where: { restaurantId } });
  }

  findRouteAccountByAccountId(accountId: string): Promise<RestaurantRazorpayRouteAccount | null> {
    return this.prisma.restaurantRazorpayRouteAccount.findUnique({ where: { accountId } });
  }

  /** Replaces the restaurant's Route account (a new one starts disabled). */
  replaceRouteAccount(
    restaurantId: string,
    data: Pick<RestaurantRazorpayRouteAccount, 'accountId' | 'source'> &
      Partial<
        Pick<RestaurantRazorpayRouteAccount, 'stakeholderId' | 'productId' | 'activationStatus'>
      >,
  ): Promise<RestaurantRazorpayRouteAccount> {
    const reset = {
      stakeholderId: null,
      productId: null,
      activationStatus: null,
      requirements: Prisma.DbNull,
      enabled: false,
    };
    return this.prisma.restaurantRazorpayRouteAccount.upsert({
      where: { restaurantId },
      create: { restaurantId, ...reset, ...data },
      update: { ...reset, ...data },
    });
  }

  updateRouteAccount(
    restaurantId: string,
    data: Partial<
      Pick<
        RestaurantRazorpayRouteAccount,
        'stakeholderId' | 'productId' | 'activationStatus' | 'enabled'
      >
    > & { requirements?: Prisma.InputJsonValue },
  ): Promise<RestaurantRazorpayRouteAccount> {
    return this.prisma.restaurantRazorpayRouteAccount.update({ where: { restaurantId }, data });
  }

  async deleteRouteAccount(restaurantId: string): Promise<void> {
    await this.prisma.restaurantRazorpayRouteAccount.deleteMany({ where: { restaurantId } });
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
