import { Injectable, NotFoundException } from '@nestjs/common';
import {
  type SendTestWhatsAppRequest,
  type SendTestWhatsAppResponse,
  type UpdateWhatsAppSettingsRequest,
  type WhatsAppSettings,
} from '@rms/api-contract';

import { receiptFileName, renderReceiptPdf, sampleReceiptInvoice } from '../bills/receipt-pdf';
import type { Actor } from '../common/auth/authenticated-request';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { WA_TEMPLATE } from '../whatsapp/whatsapp.types';
import type { WaSettingsRecord } from './whatsapp-settings.repository';
import { WhatsAppSettingsRepository } from './whatsapp-settings.repository';

/**
 * A restaurant's WhatsApp settings. Guest receipts always go from Restro's own WhatsApp
 * number, so the only setting is whether they're sent at all.
 */
@Injectable()
export class WhatsAppSettingsService {
  constructor(
    private readonly repo: WhatsAppSettingsRepository,
    private readonly whatsApp: WhatsAppService,
  ) {}

  async getSettings(actor: Actor): Promise<WhatsAppSettings> {
    return this.toResponse(await this.requireRecord(actor.restaurantId));
  }

  async updateSettings(
    actor: Actor,
    input: UpdateWhatsAppSettingsRequest,
  ): Promise<WhatsAppSettings> {
    const updated = await this.repo.update(actor.restaurantId, {
      ...(input.guestReceiptsEnabled !== undefined && {
        waGuestReceiptsEnabled: input.guestReceiptsEnabled,
      }),
      ...(input.dayClosingSummaryEnabled !== undefined && {
        waDayClosingSummaryEnabled: input.dayClosingSummaryEnabled,
      }),
    });
    return this.toResponse(updated);
  }

  /**
   * Sends a sample receipt, with a sample itemized PDF, from Restro's number so the owner can
   * see what guests get.
   */
  async sendTestMessage(
    actor: Actor,
    input: SendTestWhatsAppRequest,
  ): Promise<SendTestWhatsAppResponse> {
    await this.requireRecord(actor.restaurantId);
    const restaurant = (await this.repo.findRestaurantName(actor.restaurantId)) ?? {
      name: '',
      address: null,
      gstNumber: null,
    };
    const invoice = sampleReceiptInvoice(restaurant);
    const result = await this.whatsApp.sendTestMessage({
      toPhone: input.toPhone,
      restaurantName: restaurant.name,
      pdf: {
        bytes: await renderReceiptPdf(invoice),
        filename: receiptFileName(invoice.bill.billNumber),
      },
    });
    return {
      messageId: result.metaMessageId,
      pdfAttached: result.templateName === WA_TEMPLATE.BILL_RECEIPT,
    };
  }

  private toResponse(record: WaSettingsRecord): WhatsAppSettings {
    return {
      guestReceiptsEnabled: record.waGuestReceiptsEnabled,
      dayClosingSummaryEnabled: record.waDayClosingSummaryEnabled,
      sendingAvailable: this.whatsApp.sendingAvailable,
    };
  }

  private async requireRecord(restaurantId: string): Promise<WaSettingsRecord> {
    const record = await this.repo.findByRestaurant(restaurantId);
    if (!record) throw new NotFoundException('Restaurant not found');
    return record;
  }
}
