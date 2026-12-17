import { Injectable, Logger } from '@nestjs/common';

import {
  type WaMediaUpload,
  type WaRequest,
  type WaSendResult,
  type WhatsAppAdapter,
  WhatsAppDeliveryError,
} from './whatsapp.types';

/** Meta's pre-approved sample templates, present on every new WhatsApp Business Account. */
const SAMPLE_TEMPLATE = {
  HELLO_WORLD: 'hello_world',
  ORDER_CONFIRMATION: 'jaspers_market_order_confirmation_v1',
} as const;

/**
 * Meta WhatsApp Cloud API adapter.
 *
 * Sends template messages via POST https://graph.facebook.com/v21.0/{phone_number_id}/messages
 * Every request uses Restro's platform system-user token and phone number.
 *
 * Template parameters are positional ({{1}}, {{2}}, …) in the order the approved template
 * defines them.  The mapping for each template is documented in docs/whatsapp-rnd.md.
 *
 * Required env vars (not optional — service fails to start if missing when provider=meta):
 *   WA_API_VERSION          e.g. "v21.0"
 */
@Injectable()
export class MetaCloudApiAdapter implements WhatsAppAdapter {
  private readonly logger = new Logger(MetaCloudApiAdapter.name);
  private readonly apiVersion: string;
  private readonly baseUrl = 'https://graph.facebook.com';

  constructor(
    apiVersion: string,
    private readonly useSampleTemplates = false,
  ) {
    this.apiVersion = apiVersion;
  }

  async send(request: WaRequest): Promise<WaSendResult> {
    const url = `${this.baseUrl}/${this.apiVersion}/${request.phoneNumberId}/messages`;

    const body = {
      messaging_product: 'whatsapp',
      to: request.toPhone,
      type: 'template',
      template: this.useSampleTemplates
        ? this.buildSampleTemplate(request)
        : this.buildTemplate(request),
    };

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${request.accessToken}`,
        },
        body: JSON.stringify(body),
      });
    } catch {
      this.logger.error('Meta Cloud API network error', { template: request.template });
      throw new WhatsAppDeliveryError();
    }

    if (!response.ok) {
      let errorBody: unknown;
      try {
        errorBody = await response.json();
      } catch {
        errorBody = null;
      }
      this.logger.error('Meta Cloud API error response', {
        status: response.status,
        body: errorBody,
        template: request.template,
      });
      const metaCode = this.extractMetaCode(errorBody);
      throw new WhatsAppDeliveryError(response.status, metaCode);
    }

    const json = (await response.json()) as { messages?: Array<{ id: string }> };
    const metaMessageId = json.messages?.[0]?.id;
    if (!metaMessageId) {
      throw new WhatsAppDeliveryError(response.status, 'No message ID in response');
    }

    return { metaMessageId };
  }

  async uploadMedia(upload: WaMediaUpload): Promise<{ mediaId: string }> {
    const url = `${this.baseUrl}/${this.apiVersion}/${upload.phoneNumberId}/media`;
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', upload.mimeType);
    form.append(
      'file',
      new Blob([new Uint8Array(upload.bytes)], { type: upload.mimeType }),
      upload.filename,
    );

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${upload.accessToken}` },
        body: form,
      });
    } catch {
      this.logger.error('Meta media upload network error');
      throw new WhatsAppDeliveryError(undefined, 'MEDIA_UPLOAD_FAILED');
    }
    const json = (await response.json().catch(() => null)) as { id?: string } | null;
    if (!response.ok || !json?.id) {
      this.logger.error('Meta media upload failed', { status: response.status, body: json });
      throw new WhatsAppDeliveryError(
        response.status,
        this.extractMetaCode(json) ?? 'MEDIA_UPLOAD_FAILED',
      );
    }
    return { mediaId: json.id };
  }

  // ---------------------------------------------------------------------------
  // Template body builders
  // ---------------------------------------------------------------------------

  private buildTemplate(request: WaRequest): object {
    switch (request.template) {
      case 'restro_onboarding_welcome': {
        const v = request.variables;
        return {
          name: request.template,
          language: { code: 'en' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: v.ownerName },
                { type: 'text', text: v.restaurantName },
              ],
            },
            // The approved template's "Open dashboard" button has a static URL, so it takes
            // no parameters (sending one fails with Meta error 132018).
          ],
        };
      }

      case 'restro_bill_paid_fallback': {
        const v = request.variables;
        return {
          name: request.template,
          language: { code: 'en' },
          components: [
            {
              type: 'header',
              parameters: [{ type: 'text', text: v.restaurantName }],
            },
            {
              type: 'body',
              parameters: [
                { type: 'text', text: v.guestName },
                { type: 'text', text: v.restaurantName },
                { type: 'text', text: v.billNumber },
                { type: 'text', text: v.amount },
                { type: 'text', text: v.paymentMethod },
                { type: 'text', text: v.dateTime },
              ],
            },
          ],
        };
      }

      case 'restro_bill_receipt': {
        const v = request.variables;
        return {
          name: request.template,
          language: { code: 'en' },
          components: [
            {
              type: 'header',
              parameters: [
                {
                  type: 'document',
                  document: { id: v.document.mediaId, filename: v.document.filename },
                },
              ],
            },
            {
              type: 'body',
              parameters: [
                { type: 'text', text: v.guestName },
                { type: 'text', text: v.restaurantName },
                { type: 'text', text: v.billNumber },
                { type: 'text', text: v.amount },
                { type: 'text', text: v.paymentMethod },
                { type: 'text', text: v.dateTime },
              ],
            },
          ],
        };
      }

      case 'restro_verify_code': {
        // Authentication templates take the code in the body and again for the copy-code button.
        const { code } = request.variables;
        return {
          name: request.template,
          language: { code: 'en' },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: code }] },
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: code }],
            },
          ],
        };
      }

      case 'restro_day_closing_summary': {
        const v = request.variables;
        return {
          name: request.template,
          language: { code: 'en' },
          components: [
            { type: 'header', parameters: [{ type: 'text', text: v.restaurantName }] },
            {
              type: 'body',
              parameters: [
                v.restaurantName,
                v.businessDate,
                v.totalSales,
                v.paidBills,
                v.cash,
                v.card,
                v.upi,
                v.gst,
                v.cashVariance,
                v.attentionLine,
              ].map((text) => ({ type: 'text', text })),
            },
            // The "Open Day Closing" button has a static URL, so it takes no parameters.
          ],
        };
      }

      default: {
        const exhaustiveCheck: never = request;
        void exhaustiveCheck;
        throw new Error(`Unknown WhatsApp template`);
      }
    }
  }

  /**
   * Testing only (WA_USE_SAMPLE_TEMPLATES=true): maps each Restro message onto one of Meta's
   * pre-approved sample templates so sends work before our own templates are approved.
   *   - Welcome           → hello_world (no variables)
   *   - Bill paid         → order confirmation: {{1}} guest, {{2}} bill number, {{3}} date
   *   - Verification code → order confirmation: {{2}} carries the code
   *   - Day closing       → order confirmation: restaurant, date, sales
   */
  private buildSampleTemplate(request: WaRequest): object {
    if (request.template === 'restro_onboarding_welcome') {
      return { name: SAMPLE_TEMPLATE.HELLO_WORLD, language: { code: 'en_US' } };
    }
    const [name, reference, when] =
      request.template === 'restro_verify_code'
        ? ['there', request.variables.code, 'code valid for 10 minutes']
        : request.template === 'restro_day_closing_summary'
          ? [
              request.variables.restaurantName,
              request.variables.businessDate,
              `sales ${request.variables.totalSales}`,
            ]
          : [request.variables.guestName, request.variables.billNumber, request.variables.dateTime];
    return {
      name: SAMPLE_TEMPLATE.ORDER_CONFIRMATION,
      language: { code: 'en_US' },
      components: [
        {
          type: 'body',
          parameters: [name, reference, when].map((text) => ({ type: 'text', text })),
        },
      ],
    };
  }

  private extractMetaCode(body: unknown): string | undefined {
    if (typeof body === 'object' && body !== null) {
      const err = (body as Record<string, unknown>)['error'];
      if (typeof err === 'object' && err !== null) {
        return String((err as Record<string, unknown>)['code'] ?? '');
      }
    }
    return undefined;
  }
}
