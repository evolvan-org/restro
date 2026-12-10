import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Query,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { metaMessagesValueSchema, metaWebhookPayloadSchema } from '@rms/api-contract';
import type { Request } from 'express';

import type { Env } from '../config/env.validation';
import { WhatsAppSettingsRepository } from './whatsapp-settings.repository';

/**
 * Receives Meta WhatsApp webhooks for Restro's own WABA: delivery statuses of the messages
 * Restro sends. Other fields are ignored.
 * No auth guard: each POST is checked against Meta's X-Hub-Signature-256 instead.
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
    if (verifyToken && mode === 'subscribe' && token === verifyToken) {
      this.logger.log('Meta WhatsApp webhook verified');
      return challenge;
    }
    this.logger.warn('Meta WhatsApp webhook verification failed');
    return undefined;
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleEvent(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() body: unknown,
  ): Promise<{ ok: boolean }> {
    this.assertSignature(req.rawBody, signature);

    const parsed = metaWebhookPayloadSchema.safeParse(body);
    if (!parsed.success) return { ok: true };

    for (const entry of parsed.data.entry) {
      for (const change of entry.changes) {
        await this.processChange(change.field, change.value).catch((err: unknown) => {
          this.logger.error('Failed to process WhatsApp webhook change', {
            wabaId: entry.id,
            field: change.field,
            error: String(err),
          });
        });
      }
    }
    return { ok: true };
  }

  /**
   * Meta signs each POST with HMAC-SHA256 of the raw body, keyed with the app secret.
   * Without WA_APP_SECRET only the fake provider accepts unsigned events (local dev).
   */
  private assertSignature(rawBody: Buffer | undefined, signature: string | undefined): void {
    const secret = this.config.get<string>('WA_APP_SECRET');
    if (!secret) {
      if (this.config.get<string>('WA_PROVIDER') === 'meta') {
        throw new ForbiddenException('Webhook signature cannot be checked');
      }
      return;
    }
    const expected = `sha256=${createHmac('sha256', secret)
      .update(rawBody ?? '')
      .digest('hex')}`;
    const given = Buffer.from(signature ?? '');
    const wanted = Buffer.from(expected);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
      this.logger.warn('Rejected WhatsApp webhook with a bad signature');
      throw new ForbiddenException('Invalid signature');
    }
  }

  private async processChange(field: string, value: unknown): Promise<void> {
    if (field !== 'messages') return;
    const parsed = metaMessagesValueSchema.safeParse(value);
    for (const status of parsed.success ? (parsed.data.statuses ?? []) : []) {
      await this.processStatus(status);
    }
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
