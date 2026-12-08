import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';

export const waSettingsSelect = {
  waGuestReceiptsEnabled: true,
  waSenderType: true,
  wabaId: true,
  wabaPhoneNumberId: true,
  wabaAccessToken: true,
  wabaDisplayName: true,
  wabaPhoneNumber: true,
  wabaNumberType: true,
  wabaQuality: true,
  wabaDailyLimit: true,
  wabaDisplayNameStatus: true,
  wabaDisplayNameRejection: true,
  waBillTemplateStatus: true,
  waBillTemplateRejection: true,
  waConnectedByUserId: true,
  waConnectedAt: true,
} satisfies Prisma.RestaurantSelect;

export type WaSettingsRecord = Prisma.RestaurantGetPayload<{ select: typeof waSettingsSelect }>;

@Injectable()
export class WhatsAppSettingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByRestaurant(restaurantId: string): Promise<WaSettingsRecord | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: waSettingsSelect,
    });
  }

  update(restaurantId: string, data: Prisma.RestaurantUpdateInput): Promise<WaSettingsRecord> {
    return this.prisma.restaurant.update({
      where: { id: restaurantId },
      data,
      select: waSettingsSelect,
    });
  }

  /** Another restaurant already using this phone number, if any. */
  findOtherByPhoneNumberId(
    phoneNumberId: string,
    restaurantId: string,
  ): Promise<{ id: string } | null> {
    return this.prisma.restaurant.findFirst({
      where: { wabaPhoneNumberId: phoneNumberId, id: { not: restaurantId } },
      select: { id: true },
    });
  }

  /** Restaurants connected to a WABA (webhook events are keyed by WABA ID). */
  findByWabaId(wabaId: string): Promise<Array<{ id: string } & WaSettingsRecord>> {
    return this.prisma.restaurant.findMany({
      where: { wabaId },
      select: { id: true, ...waSettingsSelect },
    });
  }

  /** Find the user name for display in settings (connected-by). */
  findUserName(userId: string): Promise<{ name: string } | null> {
    return this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  }

  /** Find the restaurant name (for WhatsApp template variables). */
  findRestaurantName(restaurantId: string): Promise<{ name: string } | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { name: true },
    });
  }

  /** Creates a WhatsAppMessage log entry. */
  createMessage(data: Prisma.WhatsAppMessageCreateInput) {
    return this.prisma.whatsAppMessage.create({ data });
  }

  /** Updates status/timestamps on a WhatsAppMessage log entry. */
  updateMessageStatus(metaMessageId: string, data: Prisma.WhatsAppMessageUpdateInput) {
    return this.prisma.whatsAppMessage.updateMany({
      where: { metaMessageId },
      data,
    });
  }

  /** Finds WA messages for a bill (for the bill-detail status card). */
  findMessagesForBill(billId: string) {
    return this.prisma.whatsAppMessage.findMany({
      where: { billId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
