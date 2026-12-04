import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type ConnectWhatsAppRequest,
  type DisconnectWhatsAppResponse,
  type ResubmitTemplateResponse,
  type SendTestWhatsAppRequest,
  type SendTestWhatsAppResponse,
  type UpdateWhatsAppSettingsRequest,
  type WhatsAppSettings,
} from '@rms/api-contract';

import type { Actor } from '../common/auth/authenticated-request';
import type { Env } from '../config/env.validation';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { WaSettingsRecord } from './whatsapp-settings.repository';
import { WhatsAppSettingsRepository } from './whatsapp-settings.repository';

@Injectable()
export class WhatsAppSettingsService {
  private readonly logger = new Logger(WhatsAppSettingsService.name);

  constructor(
    private readonly repo: WhatsAppSettingsRepository,
    private readonly whatsApp: WhatsAppService,
    private readonly config: ConfigService<Env, false>,
  ) {}

  // ---------------------------------------------------------------------------
  // GET settings
  // ---------------------------------------------------------------------------

  async getSettings(actor: Actor): Promise<WhatsAppSettings> {
    const record = await this.requireRecord(actor.restaurantId);
    return this.toResponse(record);
  }

  // ---------------------------------------------------------------------------
  // PATCH settings (toggle, sender choice)
  // ---------------------------------------------------------------------------

  async updateSettings(
    actor: Actor,
    input: UpdateWhatsAppSettingsRequest,
  ): Promise<WhatsAppSettings> {
    const updated = await this.repo.update(actor.restaurantId, {
      ...(input.guestReceiptsEnabled !== undefined && {
        waGuestReceiptsEnabled: input.guestReceiptsEnabled,
      }),
      ...(input.senderType !== undefined && { waSenderType: input.senderType }),
    });
    return this.toResponse(updated);
  }

  // ---------------------------------------------------------------------------
  // Connect (Embedded Signup callback)
  // ---------------------------------------------------------------------------

  async connect(actor: Actor, input: ConnectWhatsAppRequest): Promise<WhatsAppSettings> {
    const appId = this.config.get<string>('WA_APP_ID');
    const appSecret = this.config.get<string>('WA_APP_SECRET');

    if (!appId || !appSecret) {
      throw new ServiceUnavailableException(
        'WhatsApp is not configured on this server. Contact support.',
      );
    }

    // Exchange the short-lived code for a long-lived token via Meta Graph API.
    const tokenData = await this.exchangeCodeForToken(input.code, appId, appSecret);
    // Retrieve the WABA and phone number info from the token scope.
    const wabaInfo = await this.fetchWabaInfo(tokenData.access_token);

    const numberType = input.numberType === 'APP_COEXISTENCE' ? 'APP_COEXISTENCE' : 'API_ONLY';

    // Submit the bill-paid template immediately after connecting.
    // In a real integration this would call Meta's Message Templates API.
    // For the PoC, we set it to PENDING so the UI shows the pending state.
    const updated = await this.repo.update(actor.restaurantId, {
      wabaId: wabaInfo.wabaId,
      wabaPhoneNumberId: wabaInfo.phoneNumberId,
      wabaAccessToken: tokenData.access_token,
      wabaDisplayName: wabaInfo.displayName,
      wabaPhoneNumber: wabaInfo.phoneNumber,
      wabaNumberType: numberType,
      wabaQuality: 'GREEN',
      wabaDailyLimit: 250,
      wabaDisplayNameStatus: 'PENDING',
      waBillTemplateStatus: 'PENDING',
      waSenderType: 'OWN',
      waConnectedByUserId: actor.userId,
      waConnectedAt: new Date(),
    });

    this.logger.log('Restaurant connected WhatsApp', {
      restaurantId: actor.restaurantId,
      wabaId: wabaInfo.wabaId,
      numberType,
    });

    return this.toResponse(updated);
  }

  // ---------------------------------------------------------------------------
  // Disconnect
  // ---------------------------------------------------------------------------

  async disconnect(actor: Actor): Promise<DisconnectWhatsAppResponse> {
    const record = await this.requireRecord(actor.restaurantId);
    if (!record.wabaId) {
      throw new BadRequestException('No WhatsApp number is connected.');
    }

    await this.repo.update(actor.restaurantId, {
      wabaId: null,
      wabaPhoneNumberId: null,
      wabaAccessToken: null,
      wabaDisplayName: null,
      wabaPhoneNumber: null,
      wabaNumberType: null,
      wabaQuality: null,
      wabaDailyLimit: null,
      wabaDisplayNameStatus: null,
      wabaDisplayNameRejection: null,
      waBillTemplateStatus: 'NONE',
      waBillTemplateRejection: null,
      waSenderType: 'RESTRO',
      waConnectedByUserId: null,
      waConnectedAt: null,
    });

    this.logger.log('Restaurant disconnected WhatsApp', { restaurantId: actor.restaurantId });
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // Test message
  // ---------------------------------------------------------------------------

  async sendTestMessage(
    actor: Actor,
    input: SendTestWhatsAppRequest,
  ): Promise<SendTestWhatsAppResponse> {
    const record = await this.requireRecord(actor.restaurantId);
    const restaurantName = await this.requireRestaurantName(actor.restaurantId);
    const messageId = await this.whatsApp.sendTestMessage({
      toPhone: input.toPhone,
      restaurant: {
        name: restaurantName,
        wabaPhoneNumberId: record.wabaPhoneNumberId,
        wabaAccessToken: record.wabaAccessToken,
        waBillTemplateStatus: record.waBillTemplateStatus,
        wabaDisplayNameStatus: record.wabaDisplayNameStatus,
      },
    });
    return { messageId };
  }

  // ---------------------------------------------------------------------------
  // Resubmit template
  // ---------------------------------------------------------------------------

  async resubmitTemplate(actor: Actor): Promise<ResubmitTemplateResponse> {
    // In a real integration this calls Meta's Message Templates API to resubmit.
    // For the PoC, just reset to PENDING.
    await this.repo.update(actor.restaurantId, {
      waBillTemplateStatus: 'PENDING',
      waBillTemplateRejection: null,
    });
    return { status: 'PENDING' };
  }

  // ---------------------------------------------------------------------------
  // Response mapping
  // ---------------------------------------------------------------------------

  private async toResponse(record: WaSettingsRecord): Promise<WhatsAppSettings> {
    let connectedByName = '';
    if (record.waConnectedByUserId) {
      const user = await this.repo.findUserName(record.waConnectedByUserId);
      connectedByName = user?.name ?? '';
    }

    const isHealthy =
      !!record.wabaPhoneNumberId &&
      record.wabaDisplayNameStatus === 'APPROVED' &&
      record.waBillTemplateStatus === 'APPROVED';

    const fallbackReason = record.wabaPhoneNumberId
      ? record.wabaDisplayNameStatus !== 'APPROVED'
        ? 'Display name pending Meta review'
        : record.waBillTemplateStatus !== 'APPROVED'
          ? 'Template not approved'
          : null
      : null;

    return {
      guestReceiptsEnabled: record.waGuestReceiptsEnabled,
      senderType: record.waSenderType as 'RESTRO' | 'OWN',
      connection:
        record.wabaId && record.wabaPhoneNumberId && record.wabaDisplayName && record.wabaPhoneNumber
          ? {
              wabaId: record.wabaId,
              phoneNumberId: record.wabaPhoneNumberId,
              displayName: record.wabaDisplayName,
              phoneNumber: record.wabaPhoneNumber,
              numberType: (record.wabaNumberType ?? 'API_ONLY') as 'APP_COEXISTENCE' | 'API_ONLY',
              quality: (record.wabaQuality ?? 'GREEN') as 'GREEN' | 'YELLOW' | 'RED',
              dailyLimit: record.wabaDailyLimit ?? 250,
              displayNameStatus: (record.wabaDisplayNameStatus ?? 'PENDING') as
                | 'APPROVED'
                | 'PENDING'
                | 'REJECTED',
              displayNameRejection: record.wabaDisplayNameRejection,
              billTemplateStatus: record.waBillTemplateStatus as
                | 'NONE'
                | 'PENDING'
                | 'APPROVED'
                | 'REJECTED',
              billTemplateRejection: record.waBillTemplateRejection,
              connectedByUserId: record.waConnectedByUserId ?? '',
              connectedByName,
              connectedAt: record.waConnectedAt?.toISOString() ?? new Date().toISOString(),
              isHealthy,
              fallbackReason,
            }
          : null,
    };
  }

  // ---------------------------------------------------------------------------
  // Meta API helpers (token exchange + WABA info)
  // ---------------------------------------------------------------------------

  private async exchangeCodeForToken(
    code: string,
    appId: string,
    appSecret: string,
  ): Promise<{ access_token: string }> {
    const url = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
    url.searchParams.set('client_id', appId);
    url.searchParams.set('client_secret', appSecret);
    url.searchParams.set('code', code);

    const response = await fetch(url.toString());
    if (!response.ok) {
      this.logger.error('Meta token exchange failed', { status: response.status });
      throw new BadRequestException('Meta authorisation failed. Please try again.');
    }
    return response.json() as Promise<{ access_token: string }>;
  }

  private async fetchWabaInfo(accessToken: string): Promise<{
    wabaId: string;
    phoneNumberId: string;
    displayName: string;
    phoneNumber: string;
  }> {
    // Fetch the WhatsApp Business Accounts the token can access.
    const url = `https://graph.facebook.com/v21.0/me/businesses?fields=whatsapp_business_accounts{id,phone_numbers{id,display_phone_number,verified_name}}&access_token=${accessToken}`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new BadRequestException('Failed to retrieve WhatsApp Business Account info.');
    }
    const data = (await response.json()) as {
      data?: Array<{
        whatsapp_business_accounts?: {
          data?: Array<{
            id: string;
            phone_numbers?: {
              data?: Array<{ id: string; display_phone_number: string; verified_name: string }>;
            };
          }>;
        };
      }>;
    };

    const waba = data.data?.[0]?.whatsapp_business_accounts?.data?.[0];
    const phone = waba?.phone_numbers?.data?.[0];

    if (!waba || !phone) {
      throw new BadRequestException(
        'No WhatsApp Business Account found. Make sure you granted Restro access in the Facebook window.',
      );
    }

    return {
      wabaId: waba.id,
      phoneNumberId: phone.id,
      displayName: phone.verified_name,
      phoneNumber: phone.display_phone_number,
    };
  }

  private async requireRecord(restaurantId: string): Promise<WaSettingsRecord> {
    const record = await this.repo.findByRestaurant(restaurantId);
    if (!record) throw new NotFoundException('Restaurant not found');
    return record;
  }

  private async requireRestaurantName(restaurantId: string): Promise<string> {
    // Re-use the restaurant settings approach (a slim query just for name)
    const prisma = (this.repo as unknown as { prisma: { restaurant: { findUnique: (args: unknown) => Promise<{ name: string } | null> } } }).prisma;
    const r = await prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { name: true } });
    return r?.name ?? '';
  }
}
