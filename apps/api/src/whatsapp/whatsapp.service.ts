import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Feature } from '@rms/entitlements';

import type { Env } from '../config/env.validation';
import { EntitlementsService } from '../entitlements/entitlements.service';
import {
  type BillPaidVariables,
  type DayClosingSummaryVariables,
  META_TEMPLATE_MISSING,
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
 *   - sendDayClosingSummary – end-of-day summary to owners and managers (best-effort)
 *   - sendVerificationCode  – one-time codes (throws on failure)
 *   - sendTestMessage       – a sample receipt (with a sample PDF) from Settings (throws on failure)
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
    private readonly entitlements: EntitlementsService,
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
   * Sends a guest receipt from Restro's number, on behalf of the restaurant. With a PDF it goes
   * as the `restro_bill_receipt` template with the itemized receipt attached; if that template
   * isn't approved yet, or the upload fails, it falls back to the text-only receipt so the guest
   * still hears about the payment. Best-effort: never throws on a delivery failure.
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
    pdf?: { bytes: Buffer; filename: string };
    /** Distinguishes several receipts for one bill (QR guests who each paid a share). */
    idempotencySuffix?: string;
  }): Promise<{
    metaMessageId: string | null;
    senderReason: string | null;
    templateName: string;
  }> {
    const { restaurantId, guestPhone } = params;
    const fallbackName = WA_TEMPLATE.BILL_PAID_FALLBACK;

    if (!params.guestReceiptsEnabled) {
      return {
        metaMessageId: null,
        senderReason: 'Guest receipts disabled',
        templateName: fallbackName,
      };
    }
    // A downgraded restaurant keeps its saved setting; the package decides whether it's sent.
    if (!(await this.entitlements.hasFeature(restaurantId, Feature.WHATSAPP))) {
      this.logger.debug('WhatsApp is not in the package; skipping guest receipt', { restaurantId });
      return {
        metaMessageId: null,
        senderReason: 'WhatsApp is not in the plan',
        templateName: fallbackName,
      };
    }
    if (!(await this.entitlements.isActive(restaurantId))) {
      this.logger.debug('The plan has expired; skipping guest receipt', { restaurantId });
      return {
        metaMessageId: null,
        senderReason: 'The plan has expired',
        templateName: fallbackName,
      };
    }
    const credentials = this.credentials();
    if (!credentials) {
      this.logger.warn('WA platform credentials not configured; skipping guest receipt', {
        restaurantId,
      });
      return {
        metaMessageId: null,
        senderReason: "Restro's WhatsApp number isn't set up",
        templateName: fallbackName,
      };
    }

    const variables: BillPaidVariables = {
      guestName: params.guestName,
      restaurantName: params.restaurantName,
      billNumber: params.billNumber,
      amount: params.amount,
      paymentMethod: params.paymentMethod,
      dateTime: params.dateTime,
    };
    const suffix = params.idempotencySuffix ? `_${params.idempotencySuffix}` : '';
    const context = { flow: 'bill-paid-receipt', restaurantId, toPhone: guestPhone };

    if (params.pdf) {
      try {
        const { mediaId } = await this.adapter.uploadMedia({
          ...credentials,
          bytes: params.pdf.bytes,
          filename: params.pdf.filename,
          mimeType: 'application/pdf',
        });
        const result = await this.adapter.send({
          toPhone: guestPhone,
          template: WA_TEMPLATE.BILL_RECEIPT,
          variables: { ...variables, document: { mediaId, filename: params.pdf.filename } },
          idempotencyKey: `bill_receipt_${restaurantId}_${params.billNumber}${suffix}`,
          ...credentials,
        });
        return {
          metaMessageId: result.metaMessageId,
          senderReason: null,
          templateName: WA_TEMPLATE.BILL_RECEIPT,
        };
      } catch (error) {
        if (!(error instanceof WhatsAppDeliveryError)) throw error;
        this.logger.warn('PDF receipt not sent; falling back to the text receipt', {
          ...context,
          waCode: error.code,
          waError: error.metaError,
          templateMissing: error.metaError === META_TEMPLATE_MISSING,
        });
      }
    }

    const metaMessageId = await deliverWhatsAppBestEffort(this.logger, context, async () => {
      const result = await this.adapter.send({
        toPhone: guestPhone,
        template: fallbackName,
        variables,
        idempotencyKey: `bill_paid_fallback_${restaurantId}_${params.billNumber}${suffix}`,
        ...credentials,
      });
      return result.metaMessageId;
    });
    return { metaMessageId, senderReason: null, templateName: fallbackName };
  }

  /** Restro's platform number and token; stand-ins in fake mode; null when not configured. */
  private credentials(): { phoneNumberId: string; accessToken: string } | null {
    const fake = this.config.get<string>('WA_PROVIDER') === 'fake';
    const phoneNumberId = this.platformPhoneNumberId ?? (fake ? 'fake' : undefined);
    const accessToken = this.platformAccessToken ?? (fake ? 'fake' : undefined);
    return phoneNumberId && accessToken ? { phoneNumberId, accessToken } : null;
  }

  // ---------------------------------------------------------------------------
  // Day-closing summary (REST-131)
  // ---------------------------------------------------------------------------

  /**
   * Sends the end-of-day summary to one owner or manager from Restro's number. Best-effort: a
   * delivery failure is logged and reported through `senderReason`, never thrown, so it can't
   * affect the close. The key carries the close time, so a re-close after a reopen sends again
   * while a retry of the same close does not.
   */
  async sendDayClosingSummary(params: {
    restaurantId: string;
    userId: string;
    toPhone: string;
    businessDate: string;
    closedAt: Date;
    variables: DayClosingSummaryVariables;
  }): Promise<{
    metaMessageId: string | null;
    senderReason: string | null;
    templateName: string;
  }> {
    const templateName = WA_TEMPLATE.DAY_CLOSING_SUMMARY;
    const credentials = this.credentials();
    if (!credentials) {
      this.logger.warn('WA platform credentials not configured; skipping day-closing summary', {
        restaurantId: params.restaurantId,
      });
      return {
        metaMessageId: null,
        senderReason: "Restro's WhatsApp number isn't set up",
        templateName,
      };
    }
    let senderReason: string | null = null;
    const metaMessageId = await deliverWhatsAppBestEffort(
      this.logger,
      { flow: 'day-closing-summary', restaurantId: params.restaurantId, toPhone: params.toPhone },
      async () => {
        try {
          const result = await this.adapter.send({
            toPhone: params.toPhone,
            template: templateName,
            variables: params.variables,
            idempotencyKey: `day_closing_${params.restaurantId}_${params.businessDate}_${params.closedAt.getTime()}_${params.userId}`,
            ...credentials,
          });
          return result.metaMessageId;
        } catch (error) {
          if (error instanceof WhatsAppDeliveryError) {
            senderReason =
              error.metaError === META_TEMPLATE_MISSING
                ? 'Template not approved yet'
                : 'WhatsApp did not accept the message';
          }
          throw error;
        }
      },
    );
    return { metaMessageId, senderReason: metaMessageId ? null : senderReason, templateName };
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
   * Sends a sample receipt from Restro's number, with a sample PDF when one is given (not
   * best-effort: the user wants to know if it fails). Falls back to the text receipt only when
   * the PDF template isn't approved yet. Returns the message ID and the template used.
   */
  async sendTestMessage(params: {
    toPhone: string;
    restaurantName: string;
    pdf?: { bytes: Buffer; filename: string };
  }): Promise<{ metaMessageId: string; templateName: string }> {
    const credentials = this.credentials();
    if (!credentials) throw new WhatsAppDeliveryError(undefined, 'NOT_CONFIGURED');
    const variables: BillPaidVariables = {
      guestName: 'Guest',
      restaurantName: params.restaurantName,
      billNumber: 'INV-TEST',
      amount: 'INR 500.00',
      paymentMethod: 'UPI',
      dateTime: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    };
    const idempotencyKey = `test_${params.toPhone}_${Date.now()}`;
    if (params.pdf) {
      try {
        const { mediaId } = await this.adapter.uploadMedia({
          ...credentials,
          bytes: params.pdf.bytes,
          filename: params.pdf.filename,
          mimeType: 'application/pdf',
        });
        const result = await this.adapter.send({
          toPhone: params.toPhone,
          template: WA_TEMPLATE.BILL_RECEIPT,
          variables: { ...variables, document: { mediaId, filename: params.pdf.filename } },
          idempotencyKey,
          ...credentials,
        });
        return { metaMessageId: result.metaMessageId, templateName: WA_TEMPLATE.BILL_RECEIPT };
      } catch (error) {
        if (!(error instanceof WhatsAppDeliveryError) || error.metaError !== META_TEMPLATE_MISSING)
          throw error;
        this.logger.warn('restro_bill_receipt is not approved yet; test uses the text receipt');
      }
    }
    const result = await this.adapter.send({
      toPhone: params.toPhone,
      template: WA_TEMPLATE.BILL_PAID_FALLBACK,
      variables,
      idempotencyKey,
      ...credentials,
    });
    return { metaMessageId: result.metaMessageId, templateName: WA_TEMPLATE.BILL_PAID_FALLBACK };
  }
}
