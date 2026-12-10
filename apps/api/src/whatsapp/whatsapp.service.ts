import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.validation';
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
 * High-level WhatsApp service. Every message goes from Restro's own platform number:
 *   - sendBillPaidReceipt   – after a payment is recorded (best-effort)
 *   - sendOnboardingWelcome – after onboarding completes (best-effort)
 *   - sendVerificationCode  – one-time codes (throws on failure)
 *   - sendTestMessage       – a sample receipt from Settings (throws on failure)
 *
 * Best-effort sends log a provider failure and never bubble it up to callers.
 */
@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);

  /** Restro platform phone-number ID (sends every message). */
  private readonly platformPhoneNumberId: string | undefined;
  /** Restro platform system-user access token. */
  private readonly platformAccessToken: string | undefined;

  constructor(
    @Inject(WHATSAPP_ADAPTER) private readonly adapter: WhatsAppAdapter,
    private readonly config: ConfigService<Env, false>,
  ) {
    this.platformPhoneNumberId =
      this.config.get<string>('WA_PLATFORM_PHONE_NUMBER_ID') ?? undefined;
    this.platformAccessToken = this.config.get<string>('WA_PLATFORM_ACCESS_TOKEN') ?? undefined;
  }

  // ---------------------------------------------------------------------------
  // Bill-paid receipt
  // ---------------------------------------------------------------------------

  /** True when Restro's platform number is configured, so messages can actually be sent. */
  get sendingAvailable(): boolean {
    return (
      this.config.get<string>('WA_PROVIDER') === 'fake' ||
      (!!this.platformPhoneNumberId && !!this.platformAccessToken)
    );
  }

  /**
   * Sends a bill-paid WhatsApp receipt from Restro's number, on behalf of the restaurant.
   * Returns the Meta message ID on success, null if delivery failed or was skipped.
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
    guestReceiptsEnabled: boolean;
  }): Promise<{ metaMessageId: string | null; senderReason: string | null }> {
    const { restaurantId, guestPhone } = params;

    if (!params.guestReceiptsEnabled) {
      return { metaMessageId: null, senderReason: 'Guest receipts disabled' };
    }
    if (!this.platformPhoneNumberId || !this.platformAccessToken) {
      this.logger.warn('WA platform credentials not configured; skipping guest receipt', {
        restaurantId,
      });
      return { metaMessageId: null, senderReason: "Restro's WhatsApp number isn't set up" };
    }

    const variables: BillPaidVariables = {
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      billNumber: params.billNumber,
      amount: params.amount,
      paymentMethod: params.paymentMethod,
      dateTime: params.dateTime,
    };
    const idempotencyKey = `bill_paid_fallback_${restaurantId}_${params.billNumber}`;
    const metaMessageId = await deliverWhatsAppBestEffort(
      this.logger,
      { flow: 'bill-paid-receipt', restaurantId, toPhone: guestPhone },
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
    return { metaMessageId, senderReason: null };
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
   * Sends a sample receipt from Restro's number (not best-effort: the user wants to know if it
   * fails).
   */
  async sendTestMessage(params: { toPhone: string; restaurantName: string }): Promise<string> {
    if (!this.platformPhoneNumberId || !this.platformAccessToken) {
      throw new WhatsAppDeliveryError(undefined, 'NOT_CONFIGURED');
    }
    const result = await this.adapter.send({
      toPhone: params.toPhone,
      template: WA_TEMPLATE.BILL_PAID_FALLBACK,
      variables: {
        guestName: 'Guest',
        restaurantName: params.restaurantName,
        billNumber: 'B-TEST',
        amount: '500.00',
        paymentMethod: 'UPI',
        dateTime: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      },
      idempotencyKey: `test_${params.toPhone}_${Date.now()}`,
      phoneNumberId: this.platformPhoneNumberId,
      accessToken: this.platformAccessToken,
    });
    return result.metaMessageId;
  }
}
