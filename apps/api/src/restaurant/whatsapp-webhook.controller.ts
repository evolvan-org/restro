import { Body, Controller, Get, HttpCode, HttpStatus, Logger, Post, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { type MetaWebhookPayload, metaWebhookPayloadSchema } from '@rms/api-contract';

import type { Env } from '../config/env.validation';
import { WhatsAppSettingsRepository } from './whatsapp-settings.repository';

/**
 * Receives Meta WhatsApp delivery-status webhooks.
 * No auth guard: Meta calls this endpoint with its own verification token.
 * Not exposed in Swagger (internal webhook).
 */
@ApiExcludeController()
@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  private readonly logger = new Logger(WhatsAppWebhookController.name);

  constructor(
    private readonly repo: WhatsAppSettingsRepository,
    private readonly config: ConfigService<Env, false>,
  ) {}

  /** Meta webhook verification (GET challenge). */
  @Get()
  verifyWebhook(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ): string | undefined {
    const verifyToken = this.config.get<string>('WA_WEBHOOK_VERIFY_TOKEN');
    if (mode === 'subscribe' && token === verifyToken) {
      this.logger.log('Meta WhatsApp webhook verified');
      return challenge;
    }
    this.logger.warn('Meta WhatsApp webhook verification failed', { token });
    return undefined;
  }

  /** Inbound delivery-status events. */
  @Post()
  @HttpCode(HttpStatus.OK)
  async handleEvent(@Body() body: unknown): Promise<{ ok: boolean }> {
    const parsed = metaWebhookPayloadSchema.safeParse(body);
    if (!parsed.success) {
      // Meta sends other event types (business profile changes, etc.); ignore silently.
      return { ok: true };
    }

    const payload: MetaWebhookPayload = parsed.data;
    for (const entry of payload.entry) {
      for (const change of entry.changes) {
        for (const status of change.value.statuses ?? []) {
          await this.processStatus(status).catch((err) => {
            this.logger.error('Failed to process WA webhook status', {
              metaMessageId: status.id,
              error: String(err),
            });
          });
        }
      }
    }

    return { ok: true };
  }

  private async processStatus(status: {
    id: string;
    status: 'sent' | 'delivered' | 'read' | 'failed';
    timestamp: string;
    errors?: Array<{ code: number; title: string }>;
  }): Promise<void> {
    const ts = new Date(Number(status.timestamp) * 1000);

    switch (status.status) {
      case 'sent':
        await this.repo.updateMessageStatus(status.id, { status: 'SENT', sentAt: ts });
        break;
      case 'delivered':
        await this.repo.updateMessageStatus(status.id, { status: 'DELIVERED', deliveredAt: ts });
        break;
      case 'read':
        await this.repo.updateMessageStatus(status.id, { status: 'READ', readAt: ts });
        break;
      case 'failed': {
        const failReason = status.errors?.[0]
          ? `${status.errors[0].code}: ${status.errors[0].title}`
          : 'Unknown';
        await this.repo.updateMessageStatus(status.id, {
          status: 'FAILED',
          failReason,
          failedAt: ts,
        });
        break;
      }
    }
  }
}
