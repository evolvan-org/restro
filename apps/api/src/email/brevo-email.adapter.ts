import { createHash } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { type EmailAdapter, EmailDeliveryError, type ProviderEmail } from './email.types';

const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
// Sends run inside user-facing requests: keep the worst case (2 x 5s plus one backoff) well under
// typical 30s proxy timeouts, so a slow provider can't turn a success into a gateway error.
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_ATTEMPTS = 2;

@Injectable()
export class BrevoEmailAdapter implements EmailAdapter {
  private readonly logger = new Logger(BrevoEmailAdapter.name);

  constructor(private readonly config: ConfigService) {}

  async send(message: ProviderEmail): Promise<void> {
    let lastStatus: number | undefined;
    let reason: string | undefined;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const response = await fetch(BREVO_SEND_URL, {
          method: 'POST',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: {
            accept: 'application/json',
            'api-key': this.config.getOrThrow<string>('EMAIL_PROVIDER_API_KEY'),
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            sender: {
              email: this.config.getOrThrow<string>('EMAIL_FROM_ADDRESS'),
              name: this.config.getOrThrow<string>('EMAIL_FROM_NAME'),
            },
            to: [message.to],
            templateId: message.templateId,
            params: message.variables,
            headers: { idempotencyKey: toUuid(message.idempotencyKey) },
            tags: [message.templateKey.toLowerCase()],
            ...(message.attachments?.length && {
              attachment: message.attachments.map((file) => ({
                name: file.name,
                content: file.content.toString('base64'),
              })),
            }),
          }),
        });

        if (response.ok) return;
        lastStatus = response.status;
        reason = await rejectionReason(response);
        if (!isRetryableStatus(response.status) || attempt === MAX_ATTEMPTS) break;
        await retryDelay(attempt, response.headers.get('retry-after'));
      } catch (error) {
        if (attempt === MAX_ATTEMPTS) {
          this.logger.error('Brevo request failed', errorDiagnostics(error));
          throw new EmailDeliveryError();
        }
        await retryDelay(attempt);
      }
    }

    this.logger.error('Brevo rejected transactional email', {
      template: message.templateKey,
      status: lastStatus,
      reason,
    });
    throw new EmailDeliveryError(lastStatus);
  }
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Brevo refuses longer keys than a UUID. The same key always gives the same UUID. */
function toUuid(key: string): string {
  if (UUID.test(key)) return key;
  const hex = createHash('sha256').update(key).digest('hex');
  // Version 8 (custom) and the standard variant, so it is a valid UUID.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Brevo's own explanation, without any address it repeats back. */
async function rejectionReason(response: Response): Promise<string | undefined> {
  try {
    const { code, message } = (await response.json()) as { code?: unknown; message?: unknown };
    return `${String(code)}: ${String(message)}`.replace(/\S+@\S+/g, '[email]').slice(0, 200);
  } catch {
    return undefined;
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

async function retryDelay(attempt: number, retryAfter?: string | null): Promise<void> {
  const retryAfterMs = retryAfter ? Number(retryAfter) * 1_000 : Number.NaN;
  const delayMs = Number.isFinite(retryAfterMs)
    ? Math.min(Math.max(retryAfterMs, 0), 5_000)
    : 250 * 2 ** (attempt - 1);
  await new Promise((resolve) => setTimeout(resolve, delayMs));
}
