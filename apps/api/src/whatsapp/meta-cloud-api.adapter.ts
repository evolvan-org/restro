import { Injectable, Logger } from '@nestjs/common';

import {
  type WaRequest,
  type WaSendResult,
  type WhatsAppAdapter,
  WhatsAppDeliveryError,
} from './whatsapp.types';

/**
 * Meta WhatsApp Cloud API adapter.
 *
 * Sends template messages via POST https://graph.facebook.com/v21.0/{phone_number_id}/messages
 * Each request uses the per-restaurant access token (from Embedded Signup) or the platform
 * system-user token for Restro's own messages.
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

  constructor(apiVersion: string) {
    this.apiVersion = apiVersion;
  }

  async send(request: WaRequest): Promise<WaSendResult> {
    const url = `${this.baseUrl}/${this.apiVersion}/${request.phoneNumberId}/messages`;

    const body = {
      messaging_product: 'whatsapp',
      to: request.toPhone,
      type: 'template',
      template: this.buildTemplate(request),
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
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: v.dashboardUrl }],
            },
          ],
        };
      }

      case 'restro_bill_paid': {
        const v = request.variables;
        return {
          name: request.template,
          language: { code: 'en' },
          components: [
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

      default: {
        const exhaustiveCheck: never = request;
        void exhaustiveCheck;
        throw new Error(`Unknown WhatsApp template`);
      }
    }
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
