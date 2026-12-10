import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.validation';
import { WA_TEMPLATE } from './whatsapp.types';

/** A failed Graph API call. `metaCode` is Meta's numeric error code when it sent one. */
export class MetaGraphError extends Error {
  constructor(
    readonly status: number,
    readonly metaCode: number | undefined,
    readonly metaMessage: string,
  ) {
    super(`Meta Graph API error ${metaCode ?? status}: ${metaMessage}`);
    this.name = MetaGraphError.name;
  }
}

export type MetaPhoneNumber = {
  displayPhoneNumber: string;
  verifiedName: string;
  /** GREEN | YELLOW | RED | UNKNOWN */
  qualityRating: string | undefined;
  /** APPROVED | AVAILABLE_WITHOUT_REVIEW | PENDING_REVIEW | DECLINED | EXPIRED | NONE */
  nameStatus: string | undefined;
  /** TIER_250 | TIER_1K | TIER_10K | TIER_100K | TIER_UNLIMITED */
  messagingLimitTier: string | undefined;
};

export type MetaListedPhoneNumber = {
  id: string;
  displayPhoneNumber: string;
  verifiedName: string;
};

export type MetaTemplate = {
  id: string;
  /** APPROVED | PENDING | REJECTED | PAUSED | DISABLED | … */
  status: string;
  rejectedReason: string | undefined;
};

/**
 * The bill-paid template Restro submits to every connected restaurant's WABA.
 * Positional variables match BillPaidVariables in MetaCloudApiAdapter:
 * guest, restaurant, bill number, amount, payment method, date/time.
 */
export const BILL_PAID_TEMPLATE_DEFINITION = {
  name: WA_TEMPLATE.BILL_PAID,
  language: 'en',
  category: 'UTILITY',
  components: [
    {
      type: 'BODY',
      text:
        'Hi {{1}}, thank you for dining at {{2}}.\n\n' +
        'Your bill {{3}} for ₹{{4}} was paid by {{5}} on {{6}}.\n\n' +
        'We hope to see you again soon.',
      example: {
        body_text: [['Asha', 'Spice Garden', 'B-1042', '1,890.00', 'UPI', '4 Dec 2026, 10:42 pm']],
      },
    },
  ],
} as const;

/**
 * Management calls to Meta's Graph API for Embedded Signup: token exchange, WABA subscription,
 * phone registration and template provisioning. Message sending lives in MetaCloudApiAdapter.
 */
@Injectable()
export class MetaGraphClient {
  private readonly logger = new Logger(MetaGraphClient.name);
  private readonly baseUrl: string;

  constructor(private readonly config: ConfigService<Env, false>) {
    const version = config.get<string>('WA_API_VERSION') ?? 'v21.0';
    this.baseUrl = `https://graph.facebook.com/${version}`;
  }

  /** Exchanges the Embedded Signup code for the business's access token. */
  async exchangeCode(code: string): Promise<string> {
    const params = new URLSearchParams({
      client_id: this.config.get<string>('WA_APP_ID') ?? '',
      client_secret: this.config.get<string>('WA_APP_SECRET') ?? '',
      code,
    });
    const data = await this.request<{ access_token?: string }>(
      'GET',
      `/oauth/access_token?${params.toString()}`,
    );
    if (!data.access_token) throw new MetaGraphError(200, undefined, 'No access token returned');
    return data.access_token;
  }

  /**
   * The WABA IDs the business granted this token during Embedded Signup, read from the token's
   * granular scopes. Used when the popup's FINISH message is missing or has no WABA ID.
   */
  async sharedWabaIds(token: string): Promise<string[]> {
    const appToken = `${this.config.get<string>('WA_APP_ID') ?? ''}|${this.config.get<string>('WA_APP_SECRET') ?? ''}`;
    const params = new URLSearchParams({ input_token: token, access_token: appToken });
    const data = await this.request<{
      data?: { granular_scopes?: Array<{ scope: string; target_ids?: string[] }> };
    }>('GET', `/debug_token?${params.toString()}`);
    const ids = new Set<string>();
    for (const grant of data.data?.granular_scopes ?? []) {
      if (grant.scope !== 'whatsapp_business_management') continue;
      for (const id of grant.target_ids ?? []) ids.add(id);
    }
    return [...ids];
  }

  /** The phone numbers on a WABA. */
  async listPhoneNumbers(wabaId: string, token: string): Promise<MetaListedPhoneNumber[]> {
    const data = await this.request<{
      data?: Array<{ id: string; display_phone_number?: string; verified_name?: string }>;
    }>('GET', `/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name`, token);
    return (data.data ?? []).map((n) => ({
      id: n.id,
      displayPhoneNumber: n.display_phone_number ?? '',
      verifiedName: n.verified_name ?? '',
    }));
  }

  /** Subscribes Restro's app to the WABA so its webhooks reach us. */
  async subscribeApp(wabaId: string, token: string): Promise<void> {
    await this.request('POST', `/${wabaId}/subscribed_apps`, token);
  }

  async unsubscribeApp(wabaId: string, token: string): Promise<void> {
    await this.request('DELETE', `/${wabaId}/subscribed_apps`, token);
  }

  /** Registers an API-only number for Cloud API use. Never call this for Coexistence numbers. */
  async registerPhone(phoneNumberId: string, token: string, pin: string): Promise<void> {
    await this.request('POST', `/${phoneNumberId}/register`, token, {
      messaging_product: 'whatsapp',
      pin,
    });
  }

  async getPhoneNumber(phoneNumberId: string, token: string): Promise<MetaPhoneNumber> {
    const fields =
      'display_phone_number,verified_name,quality_rating,name_status,messaging_limit_tier';
    const data = await this.request<{
      display_phone_number: string;
      verified_name: string;
      quality_rating?: string;
      name_status?: string;
      messaging_limit_tier?: string;
    }>('GET', `/${phoneNumberId}?fields=${fields}`, token);
    return {
      displayPhoneNumber: data.display_phone_number,
      verifiedName: data.verified_name,
      qualityRating: data.quality_rating,
      nameStatus: data.name_status,
      messagingLimitTier: data.messaging_limit_tier,
    };
  }

  /** The bill-paid template on this WABA, or null if it was never submitted. */
  async findBillTemplate(wabaId: string, token: string): Promise<MetaTemplate | null> {
    const params = new URLSearchParams({
      name: BILL_PAID_TEMPLATE_DEFINITION.name,
      fields: 'id,name,language,status,rejected_reason',
    });
    const data = await this.request<{
      data?: Array<{
        id: string;
        name: string;
        language: string;
        status: string;
        rejected_reason?: string;
      }>;
    }>('GET', `/${wabaId}/message_templates?${params.toString()}`, token);
    // The name filter is a prefix match, so check the exact name and language.
    const match = data.data?.find(
      (t) =>
        t.name === BILL_PAID_TEMPLATE_DEFINITION.name &&
        t.language === BILL_PAID_TEMPLATE_DEFINITION.language,
    );
    return match ? toTemplate(match) : null;
  }

  async createBillTemplate(wabaId: string, token: string): Promise<MetaTemplate> {
    const data = await this.request<{ id: string; status: string }>(
      'POST',
      `/${wabaId}/message_templates`,
      token,
      BILL_PAID_TEMPLATE_DEFINITION,
    );
    return { id: data.id, status: data.status, rejectedReason: undefined };
  }

  /** Edits a rejected or paused template, which sends it back to review. */
  async resubmitBillTemplate(templateId: string, token: string): Promise<void> {
    await this.request('POST', `/${templateId}`, token, {
      category: BILL_PAID_TEMPLATE_DEFINITION.category,
      components: BILL_PAID_TEMPLATE_DEFINITION.components,
    });
  }

  private async request<T = unknown>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    token?: string,
    body?: unknown,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          ...(token && { Authorization: `Bearer ${token}` }),
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    } catch (error) {
      throw new MetaGraphError(0, undefined, `Network error: ${String(error)}`);
    }

    const json = (await response.json().catch(() => null)) as
      (T & { error?: { code?: number; message?: string; error_user_msg?: string } }) | null;
    if (!response.ok || json?.error) {
      const error = json?.error;
      // Log the route without its query string: the token exchange carries the app secret.
      this.logger.error('Meta Graph API call failed', {
        method,
        path: path.split('?')[0],
        status: response.status,
        code: error?.code,
        message: error?.message,
      });
      throw new MetaGraphError(
        response.status,
        error?.code,
        error?.error_user_msg ?? error?.message ?? 'Unknown error',
      );
    }
    return json as T;
  }
}

function toTemplate(t: { id: string; status: string; rejected_reason?: string }): MetaTemplate {
  return {
    id: t.id,
    status: t.status,
    rejectedReason:
      t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : undefined,
  };
}
