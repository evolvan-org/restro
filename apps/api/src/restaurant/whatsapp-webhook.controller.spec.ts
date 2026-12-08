import { createHmac } from 'node:crypto';

import { ForbiddenException, type RawBodyRequest } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

import type { WhatsAppSettingsRepository } from './whatsapp-settings.repository';
import type { WhatsAppSettingsService } from './whatsapp-settings.service';
import { WhatsAppWebhookController } from './whatsapp-webhook.controller';

function setup(env: Record<string, string | undefined> = { WA_APP_SECRET: 'app-secret' }) {
  const repo = { updateMessageStatus: jest.fn() };
  const settings = { applyTemplateStatus: jest.fn(), refreshPhoneNumbers: jest.fn() };
  const controller = new WhatsAppWebhookController(
    repo as unknown as WhatsAppSettingsRepository,
    settings as unknown as WhatsAppSettingsService,
    { get: (k: string) => env[k] } as unknown as ConfigService,
  );
  return { controller, repo, settings };
}

function post(ctx: ReturnType<typeof setup>, body: unknown, signature?: string) {
  const raw = Buffer.from(JSON.stringify(body));
  const sig = signature ?? `sha256=${createHmac('sha256', 'app-secret').update(raw).digest('hex')}`;
  return ctx.controller.handleEvent({ rawBody: raw } as RawBodyRequest<Request>, sig, body);
}

const envelope = (field: string, value: unknown) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: '111', changes: [{ field, value }] }],
});

describe('WhatsAppWebhookController', () => {
  it('rejects a bad or missing signature', async () => {
    const ctx = setup();
    const body = envelope('messages', {});
    await expect(post(ctx, body, 'sha256=bad')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      ctx.controller.handleEvent(
        { rawBody: Buffer.from('{}') } as RawBodyRequest<Request>,
        undefined,
        {},
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses unsigned events with the meta provider and no app secret', async () => {
    const ctx = setup({ WA_PROVIDER: 'meta' });
    await expect(post(ctx, {}, 'sha256=x')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('records delivery statuses', async () => {
    const ctx = setup();
    await post(
      ctx,
      envelope('messages', {
        messaging_product: 'whatsapp',
        statuses: [{ id: 'wamid.1', status: 'delivered', timestamp: '1765000000' }],
      }),
    );
    expect(ctx.repo.updateMessageStatus).toHaveBeenCalledWith(
      'wamid.1',
      expect.objectContaining({ status: 'DELIVERED' }),
    );
  });

  it('routes template reviews and phone-number changes by WABA', async () => {
    const ctx = setup();
    await post(
      ctx,
      envelope('message_template_status_update', {
        event: 'APPROVED',
        message_template_name: 'restro_bill_paid',
        message_template_language: 'en',
        reason: 'NONE',
      }),
    );
    expect(ctx.settings.applyTemplateStatus).toHaveBeenCalledWith('111', {
      name: 'restro_bill_paid',
      language: 'en',
      event: 'APPROVED',
      reason: 'NONE',
    });

    await post(ctx, envelope('phone_number_quality_update', { event: 'FLAGGED' }));
    expect(ctx.settings.refreshPhoneNumbers).toHaveBeenCalledWith('111');
  });
});
