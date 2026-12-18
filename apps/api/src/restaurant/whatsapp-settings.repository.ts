import { Injectable } from '@nestjs/common';
import { Prisma } from '@rms/db';

import { PrismaService } from '../common/database/prisma.service';

export const waSettingsSelect = {
  waGuestReceiptsEnabled: true,
  waDayClosingSummaryEnabled: true,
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

  /** Find the restaurant name (for WhatsApp template variables). */
  /** Name, address and GSTIN: the receipt header. */
  findRestaurantName(
    restaurantId: string,
  ): Promise<{ name: string; address: string | null; gstNumber: string | null } | null> {
    return this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { name: true, address: true, gstNumber: true },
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
