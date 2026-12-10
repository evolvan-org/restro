import { randomInt } from 'node:crypto';

import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type ChooseWhatsAppNumberRequest,
  type ConnectWhatsAppRequest,
  type ConnectWhatsAppResponse,
  type DisconnectWhatsAppResponse,
  type ResubmitTemplateResponse,
  type SendTestWhatsAppRequest,
  type SendTestWhatsAppResponse,
  type SharedWhatsAppNumber,
  type UpdateWhatsAppSettingsRequest,
  type WhatsAppSettings,
} from '@rms/api-contract';

import type { Actor } from '../common/auth/authenticated-request';
import type { Env } from '../config/env.validation';
import {
  MetaGraphClient,
  MetaGraphError,
  type MetaPhoneNumber,
  type MetaTemplate,
} from '../whatsapp/meta-graph.client';
import { WaTokenCipher } from '../whatsapp/wa-token-cipher';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { WA_TEMPLATE } from '../whatsapp/whatsapp.types';
import type { WaSettingsRecord } from './whatsapp-settings.repository';
import { WhatsAppSettingsRepository } from './whatsapp-settings.repository';

@Injectable()
export class WhatsAppSettingsService {
  private readonly logger = new Logger(WhatsAppSettingsService.name);

  constructor(
    private readonly repo: WhatsAppSettingsRepository,
    private readonly whatsApp: WhatsAppService,
    private readonly config: ConfigService<Env, false>,
    private readonly graph: MetaGraphClient,
    private readonly tokens: WaTokenCipher,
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

  async connect(actor: Actor, input: ConnectWhatsAppRequest): Promise<ConnectWhatsAppResponse> {
    this.requireSignup();
    if (input.phoneNumberId) await this.assertNumberFree(input.phoneNumberId, actor.restaurantId);

    // The code is short-lived and single-use, so exchange it before anything else.
    const token = await this.metaStep(
      () => this.graph.exchangeCode(input.code),
      (e) =>
        new BadRequestException(
          `Meta didn't accept the sign-in (${e.metaMessage}). Close the window and connect again.`,
        ),
    );

    // Coexistence reports only the WABA, and sometimes Meta sends no FINISH message at all.
    // Then the token's granted WABAs and their numbers tell us what the owner shared.
    if (input.wabaId && input.phoneNumberId) {
      const target = { wabaId: input.wabaId, phoneNumberId: input.phoneNumberId };
      return {
        status: 'connected',
        settings: await this.finishConnect(actor, token, target, input.numberType),
      };
    }
    const wabaIds = input.wabaId ? [input.wabaId] : await this.grantedWabaIds(token);
    const numbers = await this.numbersOn(wabaIds, token);
    const candidates = input.phoneNumberId
      ? numbers.filter((n) => n.phoneNumberId === input.phoneNumberId)
      : numbers;

    this.logger.log('Resolved WhatsApp number after Embedded Signup', {
      restaurantId: actor.restaurantId,
      hadWabaId: !!input.wabaId,
      hadPhoneNumberId: !!input.phoneNumberId,
      wabaCount: wabaIds.length,
      numberCount: candidates.length,
    });

    const [only] = candidates;
    if (!only) throw new BadRequestException(noNumberMessage(input.numberType));
    if (candidates.length === 1) {
      return {
        status: 'connected',
        settings: await this.finishConnect(actor, token, only, input.numberType),
      };
    }
    return {
      status: 'choose_number',
      pendingToken: this.sealPending({
        token,
        restaurantId: actor.restaurantId,
        numberType: input.numberType,
        wabaIds: [...new Set(candidates.map((n) => n.wabaId))],
      }),
      numbers: candidates,
    };
  }

  /** Finishes a connect that returned `choose_number`, with the number the owner picked. */
  async chooseNumber(actor: Actor, input: ChooseWhatsAppNumberRequest): Promise<WhatsAppSettings> {
    this.requireSignup();
    const pending = this.openPending(input.pendingToken, actor.restaurantId);
    if (!pending.wabaIds.includes(input.wabaId)) {
      throw new BadRequestException(
        "That number wasn't one of the numbers you shared. Connect again.",
      );
    }
    const numbers = await this.numbersOn([input.wabaId], pending.token);
    const pick = numbers.find((n) => n.phoneNumberId === input.phoneNumberId);
    if (!pick) {
      throw new BadRequestException(
        "That number wasn't one of the numbers you shared. Connect again.",
      );
    }
    return this.finishConnect(actor, pending.token, pick, pending.numberType);
  }

  /** Subscribes, registers (API-only), reads the number and saves the connection. */
  private async finishConnect(
    actor: Actor,
    token: string,
    target: { wabaId: string; phoneNumberId: string },
    numberType: ConnectWhatsAppRequest['numberType'],
  ): Promise<WhatsAppSettings> {
    await this.assertNumberFree(target.phoneNumberId, actor.restaurantId);
    await this.metaStep(
      () => this.graph.subscribeApp(target.wabaId, token),
      (e) =>
        new BadGatewayException(
          `Couldn't link Restro to your WhatsApp Business Account: ${e.metaMessage}`,
        ),
    );
    // Coexistence numbers are already registered by the WhatsApp Business app; registering
    // them again would log the app out. Only a number that isn't on WhatsApp gets registered.
    if (numberType === 'API_ONLY') {
      const pin = randomInt(0, 1_000_000).toString().padStart(6, '0');
      await this.metaStep(
        () => this.graph.registerPhone(target.phoneNumberId, token, pin),
        (e) => new BadGatewayException(`Meta couldn't register the number: ${e.metaMessage}`),
      );
    }
    const phone = await this.metaStep(
      () => this.graph.getPhoneNumber(target.phoneNumberId, token),
      (e) => new BadGatewayException(`Couldn't read the number from Meta: ${e.metaMessage}`),
    );

    await this.repo.update(actor.restaurantId, {
      wabaId: target.wabaId,
      wabaPhoneNumberId: target.phoneNumberId,
      wabaAccessToken: this.tokens.encrypt(token),
      wabaNumberType: numberType,
      ...phoneFields(phone),
      waBillTemplateStatus: 'NONE',
      waBillTemplateRejection: null,
      waSenderType: 'OWN',
      waConnectedByUserId: actor.userId,
      waConnectedAt: new Date(),
    });

    const updated = await this.repo.update(
      actor.restaurantId,
      await this.provisionBillTemplate(target.wabaId, token),
    );

    this.logger.log('Restaurant connected WhatsApp', {
      restaurantId: actor.restaurantId,
      wabaId: target.wabaId,
      numberType,
      templateStatus: updated.waBillTemplateStatus,
    });
    return this.toResponse(updated);
  }

  private requireSignup(): void {
    if (!this.signupConfig()) {
      throw new ServiceUnavailableException(
        'WhatsApp sign-up is not set up on this server. Contact support.',
      );
    }
  }

  private async assertNumberFree(phoneNumberId: string, restaurantId: string): Promise<void> {
    if (await this.repo.findOtherByPhoneNumberId(phoneNumberId, restaurantId)) {
      throw new ConflictException(
        'This WhatsApp number is already connected to another restaurant on Restro.',
      );
    }
  }

  private grantedWabaIds(token: string): Promise<string[]> {
    return this.metaStep(
      () => this.graph.sharedWabaIds(token),
      (e) => new BadGatewayException(`Couldn't read what you shared with Restro: ${e.metaMessage}`),
    );
  }

  private async numbersOn(wabaIds: string[], token: string): Promise<SharedWhatsAppNumber[]> {
    const numbers: SharedWhatsAppNumber[] = [];
    for (const wabaId of wabaIds) {
      const listed = await this.metaStep(
        () => this.graph.listPhoneNumbers(wabaId, token),
        (e) =>
          new BadGatewayException(
            `Couldn't read your WhatsApp numbers from Meta: ${e.metaMessage}`,
          ),
      );
      for (const n of listed) {
        numbers.push({
          wabaId,
          phoneNumberId: n.id,
          displayPhoneNumber: n.displayPhoneNumber,
          verifiedName: n.verifiedName,
        });
      }
    }
    return numbers;
  }

  /** Encrypts the token and context so the web can hand them back with the owner's pick. */
  private sealPending(pending: Omit<PendingConnect, 'expiresAt'>): string {
    const sealed: PendingConnect = { ...pending, expiresAt: Date.now() + PENDING_TTL_MS };
    return this.tokens.encrypt(JSON.stringify(sealed));
  }

  private openPending(handle: string, restaurantId: string): PendingConnect {
    const expired = new BadRequestException(
      'This sign-in has expired. Close the window and connect again.',
    );
    // Only sealed handles are accepted: the cipher passes unprefixed text through as-is.
    if (!handle.startsWith('v1:')) throw expired;
    let pending: PendingConnect;
    try {
      pending = JSON.parse(this.tokens.decrypt(handle)) as PendingConnect;
    } catch {
      throw expired;
    }
    if (pending.restaurantId !== restaurantId || pending.expiresAt < Date.now()) throw expired;
    return pending;
  }

  // ---------------------------------------------------------------------------
  // Disconnect
  // ---------------------------------------------------------------------------

  async disconnect(actor: Actor): Promise<DisconnectWhatsAppResponse> {
    const record = await this.requireRecord(actor.restaurantId);
    if (!record.wabaId) {
      throw new BadRequestException('No WhatsApp number is connected.');
    }

    // Stop Restro receiving this WABA's webhooks, unless another restaurant (an outlet with a
    // second number on the same WABA) still uses it. The number itself is never deregistered,
    // so a Coexistence owner's WhatsApp Business app keeps working.
    const sharers = await this.repo.findByWabaId(record.wabaId);
    if (record.wabaAccessToken && sharers.every((r) => r.id === actor.restaurantId)) {
      try {
        await this.graph.unsubscribeApp(record.wabaId, this.tokens.decrypt(record.wabaAccessToken));
      } catch (error) {
        this.logger.warn('Could not unsubscribe from WABA; clearing the connection anyway', {
          restaurantId: actor.restaurantId,
          error: String(error),
        });
      }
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
    const record = await this.requireRecord(actor.restaurantId);
    if (!record.wabaId || !record.wabaAccessToken) {
      throw new BadRequestException('Connect a WhatsApp number first.');
    }
    const updated = await this.repo.update(
      actor.restaurantId,
      await this.provisionBillTemplate(record.wabaId, this.tokens.decrypt(record.wabaAccessToken)),
    );
    return { status: updated.waBillTemplateStatus };
  }

  // ---------------------------------------------------------------------------
  // Webhook updates (called by WhatsAppWebhookController)
  // ---------------------------------------------------------------------------

  /** Applies a message_template_status_update event to every restaurant on that WABA. */
  async applyTemplateStatus(
    wabaId: string,
    event: { name: string; language?: string; event: string; reason?: string | null },
  ): Promise<void> {
    if (event.name !== WA_TEMPLATE.BILL_PAID) return;
    if (event.language && event.language !== 'en') return;
    const { status, rejection } = templateState(event.event, event.reason ?? undefined);
    for (const restaurant of await this.repo.findByWabaId(wabaId)) {
      await this.repo.update(restaurant.id, {
        waBillTemplateStatus: status,
        waBillTemplateRejection: rejection,
      });
      this.logger.log('WhatsApp bill template status changed', {
        restaurantId: restaurant.id,
        status,
      });
    }
  }

  /** Re-reads quality, limit and display-name status after a phone-number webhook. */
  async refreshPhoneNumbers(wabaId: string): Promise<void> {
    for (const restaurant of await this.repo.findByWabaId(wabaId)) {
      if (!restaurant.wabaPhoneNumberId || !restaurant.wabaAccessToken) continue;
      const phone = await this.graph.getPhoneNumber(
        restaurant.wabaPhoneNumberId,
        this.tokens.decrypt(restaurant.wabaAccessToken),
      );
      await this.repo.update(restaurant.id, phoneFields(phone));
    }
  }

  // ---------------------------------------------------------------------------
  // Meta helpers
  // ---------------------------------------------------------------------------

  /** The Embedded Signup settings the web needs, or null if this server can't complete it. */
  private signupConfig(): WhatsAppSettings['signup'] {
    const appId = this.config.get<string>('WA_APP_ID');
    const configId = this.config.get<string>('WA_ES_CONFIG_ID');
    const hasSecret = !!this.config.get<string>('WA_APP_SECRET');
    if (!appId || !configId || !hasSecret || !this.tokens.configured) return null;
    return {
      appId,
      configId,
      apiVersion: this.config.get<string>('WA_API_VERSION') ?? 'v21.0',
    };
  }

  /**
   * Makes sure restro_bill_paid exists on the WABA: submits it if missing, resubmits it if
   * rejected or paused. A Meta failure here doesn't undo the connection: it's shown as a
   * rejection the owner can retry with "Resubmit".
   */
  private async provisionBillTemplate(
    wabaId: string,
    token: string,
  ): Promise<{ waBillTemplateStatus: TemplateStatus; waBillTemplateRejection: string | null }> {
    try {
      let template: MetaTemplate | null = await this.graph.findBillTemplate(wabaId, token);
      if (!template) {
        template = await this.graph.createBillTemplate(wabaId, token);
      } else if (template.status === 'REJECTED' || template.status === 'PAUSED') {
        await this.graph.resubmitBillTemplate(template.id, token);
        template = { ...template, status: 'PENDING', rejectedReason: undefined };
      }
      const { status, rejection } = templateState(template.status, template.rejectedReason);
      return { waBillTemplateStatus: status, waBillTemplateRejection: rejection };
    } catch (error) {
      if (!(error instanceof MetaGraphError)) throw error;
      return {
        waBillTemplateStatus: 'REJECTED',
        waBillTemplateRejection: `Couldn't submit the receipt template: ${error.metaMessage}`.slice(
          0,
          500,
        ),
      };
    }
  }

  /** Runs a Graph call and turns a Meta failure into a user-facing HTTP error. */
  private async metaStep<T>(
    call: () => Promise<T>,
    toHttp: (e: MetaGraphError) => Error,
  ): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof MetaGraphError) throw toHttp(error);
      throw error;
    }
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
      signup: this.signupConfig(),
      guestReceiptsEnabled: record.waGuestReceiptsEnabled,
      senderType: record.waSenderType as 'RESTRO' | 'OWN',
      connection:
        record.wabaId &&
        record.wabaPhoneNumberId &&
        record.wabaDisplayName &&
        record.wabaPhoneNumber
          ? {
              wabaId: record.wabaId,
              phoneNumberId: record.wabaPhoneNumberId,
              displayName: record.wabaDisplayName,
              phoneNumber: record.wabaPhoneNumber,
              numberType: (record.wabaNumberType ?? 'API_ONLY') as 'APP_COEXISTENCE' | 'API_ONLY',
              quality: (record.wabaQuality ?? 'GREEN') as 'GREEN' | 'YELLOW' | 'RED',
              dailyLimit: record.wabaDailyLimit ?? 250,
              displayNameStatus: (record.wabaDisplayNameStatus ?? 'PENDING') as
                'APPROVED' | 'PENDING' | 'REJECTED',
              displayNameRejection: record.wabaDisplayNameRejection,
              billTemplateStatus: record.waBillTemplateStatus as
                'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED',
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

  private async requireRecord(restaurantId: string): Promise<WaSettingsRecord> {
    const record = await this.repo.findByRestaurant(restaurantId);
    if (!record) throw new NotFoundException('Restaurant not found');
    return record;
  }

  private async requireRestaurantName(restaurantId: string): Promise<string> {
    return (await this.repo.findRestaurantName(restaurantId))?.name ?? '';
  }
}

type TemplateStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';

/** How long the owner has to pick a number after the popup closes. */
const PENDING_TTL_MS = 15 * 60 * 1000;

type PendingConnect = {
  token: string;
  restaurantId: string;
  numberType: ConnectWhatsAppRequest['numberType'];
  wabaIds: string[];
  expiresAt: number;
};

/** Why nothing could be connected when the owner shared no number. */
function noNumberMessage(numberType: ConnectWhatsAppRequest['numberType']): string {
  return numberType === 'APP_COEXISTENCE'
    ? "Meta didn't share a WhatsApp Business app number with Restro. In the Facebook window, " +
        'finish every step, including approving the link in the WhatsApp Business app on your ' +
        "phone. If you don't use the WhatsApp Business app, choose “A number that isn't on " +
        'WhatsApp” instead.'
    : "Meta didn't share a WhatsApp number with Restro. In the Facebook window, finish every " +
        'step, including adding the number and entering the code Meta sends to it.';
}

/** Maps Meta's template status (or webhook event) onto ours. */
function templateState(
  metaStatus: string,
  reason: string | undefined,
): { status: TemplateStatus; rejection: string | null } {
  switch (metaStatus.toUpperCase()) {
    case 'APPROVED':
      return { status: 'APPROVED', rejection: null };
    case 'REJECTED':
    case 'DISABLED':
    case 'PAUSED': {
      const label = metaStatus.toLowerCase();
      const why =
        reason && reason !== 'NONE' ? `: ${reason.replaceAll('_', ' ').toLowerCase()}` : '';
      return { status: 'REJECTED', rejection: `Meta ${label} the template${why}`.slice(0, 500) };
    }
    default:
      return { status: 'PENDING', rejection: null };
  }
}

const LIMIT_BY_TIER: Record<string, number> = {
  TIER_50: 50,
  TIER_250: 250,
  TIER_1K: 1_000,
  TIER_2K: 2_000,
  TIER_10K: 10_000,
  TIER_100K: 100_000,
  TIER_UNLIMITED: 1_000_000,
};

/** Restaurant columns that mirror the phone number's state on Meta. */
function phoneFields(phone: MetaPhoneNumber) {
  const quality = phone.qualityRating?.toUpperCase();
  const nameStatus = phone.nameStatus?.toUpperCase();
  return {
    wabaDisplayName: phone.verifiedName.slice(0, 255),
    wabaPhoneNumber: phone.displayPhoneNumber.replace(/[^\d+]/g, '').slice(0, 30),
    wabaQuality: isQuality(quality) ? quality : null,
    wabaDailyLimit: LIMIT_BY_TIER[phone.messagingLimitTier ?? ''] ?? 250,
    wabaDisplayNameStatus:
      nameStatus === 'APPROVED' || nameStatus === 'AVAILABLE_WITHOUT_REVIEW'
        ? ('APPROVED' as const)
        : nameStatus === 'DECLINED' || nameStatus === 'EXPIRED'
          ? ('REJECTED' as const)
          : ('PENDING' as const),
    wabaDisplayNameRejection:
      nameStatus === 'DECLINED' || nameStatus === 'EXPIRED'
        ? `Meta ${nameStatus.toLowerCase()} the display name`
        : null,
  };
}

function isQuality(value: string | undefined): value is 'GREEN' | 'YELLOW' | 'RED' {
  return value === 'GREEN' || value === 'YELLOW' || value === 'RED';
}
