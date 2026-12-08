import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.validation';
import { WaTokenCipher } from './wa-token-cipher';
import {
  type BillPaidVariables,
  type OnboardingWelcomeVariables,
  WA_TEMPLATE,
  WHATSAPP_ADAPTER,
  type WhatsAppAdapter,
  WhatsAppDeliveryError,
} from './whatsapp.types';
import { deliverWhatsAppBestEffort } from './whatsapp-delivery';

/**
 * High-level WhatsApp service.  Callers use the two public helpers:
 *   - sendBillPaidReceipt   – after a payment is recorded
 *   - sendOnboardingWelcome – after onboarding completes (system message, best-effort)
 *
 * Both are non-blocking best-effort: a provider failure is logged but never
 * bubbles up to callers.  The service picks the right template and sender
 * (restaurant's own WABA or Restro fallback) automatically.
 */
@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);

  /** Restro platform phone-number ID (used for system messages and fallback guest messages). */
  private readonly platformPhoneNumberId: string | undefined;
  /** Restro platform system-user access token. */
  private readonly platformAccessToken: string | undefined;

  constructor(
    @Inject(WHATSAPP_ADAPTER) private readonly adapter: WhatsAppAdapter,
    private readonly config: ConfigService<Env, false>,
    private readonly tokens: WaTokenCipher,
  ) {
    this.platformPhoneNumberId =
      this.config.get<string>('WA_PLATFORM_PHONE_NUMBER_ID') ?? undefined;
    this.platformAccessToken = this.config.get<string>('WA_PLATFORM_ACCESS_TOKEN') ?? undefined;
  }

  // ---------------------------------------------------------------------------
  // Bill-paid receipt
  // ---------------------------------------------------------------------------

  /**
   * Sends a bill-paid WhatsApp receipt.
   * Returns the Meta message ID on success, null if delivery failed or was skipped.
   *
   * Fallback logic:
   *   1. If the restaurant has a healthy own WABA, use that.
   *   2. Otherwise fall back to Restro's platform WABA (or skip if that's not configured).
   */
  async sendBillPaidReceipt(params: {
    restaurantId: string;
    restaurantName: string;
    guestPhone: string;
    guestName: string;
    billNumber: string;
    amount: string;
    paymentMethod: string;
    dateTime: string;
    restaurant: {
      waGuestReceiptsEnabled: boolean;
      waSenderType: string;
      wabaPhoneNumberId: string | null;
      wabaAccessToken: string | null;
      waBillTemplateStatus: string;
      wabaDisplayNameStatus: string | null;
    };
  }): Promise<{
    metaMessageId: string | null;
    sender: 'OWN' | 'RESTRO';
    senderReason: string | null;
  }> {
    const { restaurant, restaurantId, guestPhone } = params;

    if (!restaurant.waGuestReceiptsEnabled) {
      return { metaMessageId: null, sender: 'RESTRO', senderReason: 'Guest receipts disabled' };
    }

    // Determine sender
    const ownIsHealthy =
      restaurant.waSenderType === 'OWN' &&
      !!restaurant.wabaPhoneNumberId &&
      !!restaurant.wabaAccessToken &&
      restaurant.waBillTemplateStatus === 'APPROVED' &&
      restaurant.wabaDisplayNameStatus === 'APPROVED';

    const variables: BillPaidVariables = {
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      billNumber: params.billNumber,
      amount: params.amount,
      paymentMethod: params.paymentMethod,
      dateTime: params.dateTime,
    };

    if (ownIsHealthy) {
      const idempotencyKey = `bill_paid_${restaurantId}_${params.billNumber}`;
      const metaMessageId = await deliverWhatsAppBestEffort(
        this.logger,
        { flow: 'bill-paid-receipt-own', restaurantId, toPhone: guestPhone },
        async () => {
          const result = await this.adapter.send({
            toPhone: guestPhone,
            template: WA_TEMPLATE.BILL_PAID,
            variables,
            idempotencyKey,
            phoneNumberId: restaurant.wabaPhoneNumberId!,
            accessToken: this.tokens.decrypt(restaurant.wabaAccessToken!),
          });
          return result.metaMessageId;
        },
      );
      return { metaMessageId, sender: 'OWN', senderReason: null };
    }

    // Fallback: Restro platform WABA
    const reason = this.fallbackReason(restaurant);
    if (!this.platformPhoneNumberId || !this.platformAccessToken) {
      this.logger.warn('WA platform credentials not configured; skipping fallback receipt', {
        restaurantId,
      });
      return { metaMessageId: null, sender: 'RESTRO', senderReason: reason };
    }

    const idempotencyKey = `bill_paid_fallback_${restaurantId}_${params.billNumber}`;
    const metaMessageId = await deliverWhatsAppBestEffort(
      this.logger,
      { flow: 'bill-paid-receipt-fallback', restaurantId, toPhone: guestPhone },
      async () => {
        const result = await this.adapter.send({
          toPhone: guestPhone,
          template: WA_TEMPLATE.BILL_PAID_FALLBACK,
          variables,
          idempotencyKey,
          phoneNumberId: this.platformPhoneNumberId!,
          accessToken: this.platformAccessToken!,
        });
        return result.metaMessageId;
      },
    );
    return { metaMessageId, sender: 'RESTRO', senderReason: reason };
  }

  // ---------------------------------------------------------------------------
  // Onboarding welcome (system message – always from Restro's WABA)
  // ---------------------------------------------------------------------------

  /**
   * Sends the post-onboarding welcome message to the owner's phone.
   * Best-effort: a failure is logged, never propagated.
   * Returns the Meta message ID on success, null otherwise.
   */
  async sendOnboardingWelcome(params: {
    restaurantId: string;
    ownerPhone: string;
    ownerName: string;
    restaurantName: string;
    dashboardUrl: string;
  }): Promise<string | null> {
    if (!this.platformPhoneNumberId || !this.platformAccessToken) {
      this.logger.debug('WA platform credentials not configured; skipping onboarding welcome', {
        restaurantId: params.restaurantId,
      });
      return null;
    }

    const idempotencyKey = `onboarding_welcome_${params.restaurantId}`;
    const variables: OnboardingWelcomeVariables = {
      ownerName: params.ownerName,
      restaurantName: params.restaurantName,
      dashboardUrl: params.dashboardUrl,
    };

    return deliverWhatsAppBestEffort(
      this.logger,
      { flow: 'onboarding-welcome', restaurantId: params.restaurantId, toPhone: params.ownerPhone },
      async () => {
        const result = await this.adapter.send({
          toPhone: params.ownerPhone,
          template: WA_TEMPLATE.ONBOARDING_WELCOME,
          variables,
          idempotencyKey,
          phoneNumberId: this.platformPhoneNumberId!,
          accessToken: this.platformAccessToken!,
        });
        return result.metaMessageId;
      },
    );
  }

  // ---------------------------------------------------------------------------
  // Owner number verification (system message, not best-effort)
  // ---------------------------------------------------------------------------

  /** Sends a one-time code from Restro's platform number. Throws WhatsAppDeliveryError on failure. */
  async sendVerificationCode(params: {
    toPhone: string;
    code: string;
    idempotencyKey: string;
  }): Promise<string> {
    const fake = this.config.get<string>('WA_PROVIDER') === 'fake';
    const phoneNumberId = this.platformPhoneNumberId ?? (fake ? 'fake' : undefined);
    const accessToken = this.platformAccessToken ?? (fake ? 'fake' : undefined);
    if (!phoneNumberId || !accessToken) {
      throw new WhatsAppDeliveryError(undefined, 'NOT_CONFIGURED');
    }
    const result = await this.adapter.send({
      toPhone: params.toPhone,
      template: WA_TEMPLATE.VERIFY_CODE,
      variables: { code: params.code },
      idempotencyKey: params.idempotencyKey,
      phoneNumberId,
      accessToken,
    });
    return result.metaMessageId;
  }

  // ---------------------------------------------------------------------------
  // Test message
  // ---------------------------------------------------------------------------

  /**
   * Sends a test bill-paid message directly (not best-effort — the user wants to know if it fails).
   */
  async sendTestMessage(params: {
    toPhone: string;
    restaurant: {
      name: string;
      wabaPhoneNumberId: string | null;
      wabaAccessToken: string | null;
      waBillTemplateStatus: string;
      wabaDisplayNameStatus: string | null;
    };
  }): Promise<string> {
    const { restaurant } = params;

    const ownReady =
      !!restaurant.wabaPhoneNumberId &&
      !!restaurant.wabaAccessToken &&
      restaurant.waBillTemplateStatus === 'APPROVED';

    const phoneNumberId = ownReady ? restaurant.wabaPhoneNumberId! : this.platformPhoneNumberId;
    const accessToken = ownReady
      ? this.tokens.decrypt(restaurant.wabaAccessToken!)
      : this.platformAccessToken;

    if (!phoneNumberId || !accessToken) {
      throw new WhatsAppDeliveryError(undefined, 'No WhatsApp credentials available');
    }

    const result = await this.adapter.send({
      toPhone: params.toPhone,
      template: ownReady ? WA_TEMPLATE.BILL_PAID : WA_TEMPLATE.BILL_PAID_FALLBACK,
      variables: {
        guestName: 'Guest',
        restaurantName: restaurant.name,
        billNumber: 'B-TEST',
        amount: '500.00',
        paymentMethod: 'UPI',
        dateTime: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      },
      idempotencyKey: `test_${params.toPhone}_${Date.now()}`,
      phoneNumberId,
      accessToken,
    });

    return result.metaMessageId;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private fallbackReason(restaurant: {
    waSenderType: string;
    wabaPhoneNumberId: string | null;
    wabaAccessToken: string | null;
    waBillTemplateStatus: string;
    wabaDisplayNameStatus: string | null;
  }): string {
    if (restaurant.waSenderType !== 'OWN') return 'Sender set to Restro';
    if (!restaurant.wabaPhoneNumberId) return 'Own number not connected';
    if (restaurant.wabaDisplayNameStatus !== 'APPROVED') return 'Display name pending Meta review';
    if (restaurant.waBillTemplateStatus !== 'APPROVED') return 'Template not approved';
    return 'Own number not healthy';
  }
}
