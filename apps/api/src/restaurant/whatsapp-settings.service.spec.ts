import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

import type { Actor } from '../common/auth/authenticated-request';
import { type MetaGraphClient, MetaGraphError } from '../whatsapp/meta-graph.client';
import { WaTokenCipher } from '../whatsapp/wa-token-cipher';
import type { WhatsAppService } from '../whatsapp/whatsapp.service';
import type { WhatsAppSettingsRepository } from './whatsapp-settings.repository';
import { WhatsAppSettingsService } from './whatsapp-settings.service';

const actor = { userId: 'u1', restaurantId: 'r1' } as Actor;
const env: Record<string, string> = {
  WA_APP_ID: 'app-1',
  WA_APP_SECRET: 'secret',
  WA_ES_CONFIG_ID: 'cfg-1',
  WA_TOKEN_ENCRYPTION_KEY: 'c'.repeat(64),
  WA_API_VERSION: 'v21.0',
};
const phone = {
  displayPhoneNumber: '+91 75890 08005',
  verifiedName: 'Spice Garden',
  qualityRating: 'GREEN',
  nameStatus: 'APPROVED',
  messagingLimitTier: 'TIER_1K',
};
const input = {
  code: 'code-1',
  wabaId: '111',
  phoneNumberId: '222',
  numberType: 'APP_COEXISTENCE' as const,
};

function setup(overrides: Record<string, string | undefined> = {}) {
  const config = { get: (k: string) => (k in overrides ? overrides[k] : env[k]) };
  const tokens = new WaTokenCipher(config as unknown as ConfigService);
  let record: Record<string, unknown> = {
    waGuestReceiptsEnabled: true,
    waSenderType: 'RESTRO',
    wabaId: null,
    waBillTemplateStatus: 'NONE',
  };
  const repo = {
    findByRestaurant: jest.fn(async () => record),
    findOtherByPhoneNumberId: jest.fn().mockResolvedValue(null),
    findByWabaId: jest.fn(async () => [{ id: 'r1', ...record }]),
    findUserName: jest.fn().mockResolvedValue({ name: 'Owner' }),
    update: jest.fn(async (_id: string, data: Record<string, unknown>) => {
      record = { ...record, ...data };
      return record;
    }),
  };
  const graph = {
    exchangeCode: jest.fn().mockResolvedValue('EAAG-token'),
    subscribeApp: jest.fn(),
    unsubscribeApp: jest.fn(),
    registerPhone: jest.fn(),
    getPhoneNumber: jest.fn().mockResolvedValue(phone),
    findBillTemplate: jest.fn().mockResolvedValue(null),
    createBillTemplate: jest.fn().mockResolvedValue({ id: 't1', status: 'PENDING' }),
    resubmitBillTemplate: jest.fn(),
  };
  const service = new WhatsAppSettingsService(
    repo as unknown as WhatsAppSettingsRepository,
    {} as WhatsAppService,
    config as unknown as ConfigService,
    graph as unknown as MetaGraphClient,
    tokens,
  );
  return { service, repo, graph, tokens, record: () => record };
}

describe('WhatsAppSettingsService.connect', () => {
  it('connects a Coexistence number without registering it and submits the template', async () => {
    const ctx = setup();
    const result = await ctx.service.connect(actor, input);

    expect(ctx.graph.exchangeCode).toHaveBeenCalledWith('code-1');
    expect(ctx.graph.subscribeApp).toHaveBeenCalledWith('111', 'EAAG-token');
    expect(ctx.graph.registerPhone).not.toHaveBeenCalled();
    expect(ctx.graph.createBillTemplate).toHaveBeenCalledWith('111', 'EAAG-token');
    expect(result.connection).toMatchObject({
      phoneNumber: '+917589008005',
      displayName: 'Spice Garden',
      dailyLimit: 1000,
      displayNameStatus: 'APPROVED',
      billTemplateStatus: 'PENDING',
    });
    // Token is stored encrypted.
    const stored = ctx.record().wabaAccessToken as string;
    expect(stored).not.toContain('EAAG-token');
    expect(ctx.tokens.decrypt(stored)).toBe('EAAG-token');
  });

  it('registers an API-only number with a 6-digit PIN', async () => {
    const ctx = setup();
    await ctx.service.connect(actor, { ...input, numberType: 'API_ONLY' });
    expect(ctx.graph.registerPhone).toHaveBeenCalledWith(
      '222',
      'EAAG-token',
      expect.stringMatching(/^\d{6}$/),
    );
  });

  it('refuses a number already connected to another restaurant', async () => {
    const ctx = setup();
    ctx.repo.findOtherByPhoneNumberId.mockResolvedValue({ id: 'r2' });
    await expect(ctx.service.connect(actor, input)).rejects.toBeInstanceOf(ConflictException);
    expect(ctx.graph.exchangeCode).not.toHaveBeenCalled();
  });

  it('explains an expired sign-in code and saves nothing', async () => {
    const ctx = setup();
    ctx.graph.exchangeCode.mockRejectedValue(new MetaGraphError(400, 100, 'Code expired'));
    await expect(ctx.service.connect(actor, input)).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.repo.update).not.toHaveBeenCalled();
  });

  it('fails when Meta refuses the WABA subscription', async () => {
    const ctx = setup();
    ctx.graph.subscribeApp.mockRejectedValue(new MetaGraphError(403, 200, 'No permission'));
    await expect(ctx.service.connect(actor, input)).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('keeps the connection but shows a rejection when the template submit fails', async () => {
    const ctx = setup();
    ctx.graph.createBillTemplate.mockRejectedValue(new MetaGraphError(400, 100, 'Bad body'));
    const result = await ctx.service.connect(actor, input);
    expect(result.connection?.billTemplateStatus).toBe('REJECTED');
    expect(result.connection?.billTemplateRejection).toContain('Bad body');
  });

  it('is unavailable without a config ID or encryption key', async () => {
    for (const missing of ['WA_ES_CONFIG_ID', 'WA_TOKEN_ENCRYPTION_KEY']) {
      const ctx = setup({ [missing]: undefined });
      await expect(ctx.service.connect(actor, input)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect((await ctx.service.getSettings(actor)).signup).toBeNull();
    }
  });
});

describe('WhatsAppSettingsService template status', () => {
  it('resubmits a rejected template that already exists', async () => {
    const ctx = setup();
    await ctx.service.connect(actor, input);
    ctx.graph.findBillTemplate.mockResolvedValue({ id: 't1', status: 'REJECTED' });
    await expect(ctx.service.resubmitTemplate(actor)).resolves.toEqual({ status: 'PENDING' });
    expect(ctx.graph.resubmitBillTemplate).toHaveBeenCalledWith('t1', 'EAAG-token');
  });

  it('applies approval and rejection webhooks for restro_bill_paid only', async () => {
    const ctx = setup();
    await ctx.service.applyTemplateStatus('111', { name: 'other', event: 'APPROVED' });
    expect(ctx.repo.update).not.toHaveBeenCalled();

    await ctx.service.applyTemplateStatus('111', { name: 'restro_bill_paid', event: 'APPROVED' });
    expect(ctx.record().waBillTemplateStatus).toBe('APPROVED');

    await ctx.service.applyTemplateStatus('111', {
      name: 'restro_bill_paid',
      event: 'REJECTED',
      reason: 'INVALID_FORMAT',
    });
    expect(ctx.record()).toMatchObject({
      waBillTemplateStatus: 'REJECTED',
      waBillTemplateRejection: 'Meta rejected the template: invalid format',
    });
  });
});

describe('WhatsAppSettingsService.disconnect', () => {
  it('unsubscribes from the WABA and clears the connection', async () => {
    const ctx = setup();
    await ctx.service.connect(actor, input);
    await ctx.service.disconnect(actor);
    expect(ctx.graph.unsubscribeApp).toHaveBeenCalledWith('111', 'EAAG-token');
    expect(ctx.record()).toMatchObject({
      wabaId: null,
      wabaAccessToken: null,
      waSenderType: 'RESTRO',
    });
  });

  it('keeps the subscription when another outlet still uses the WABA', async () => {
    const ctx = setup();
    await ctx.service.connect(actor, input);
    ctx.repo.findByWabaId.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }] as never);
    await ctx.service.disconnect(actor);
    expect(ctx.graph.unsubscribeApp).not.toHaveBeenCalled();
  });

  it('still disconnects when Meta refuses the unsubscribe', async () => {
    const ctx = setup();
    await ctx.service.connect(actor, input);
    ctx.graph.unsubscribeApp.mockRejectedValue(new MetaGraphError(400, 100, 'gone'));
    await expect(ctx.service.disconnect(actor)).resolves.toEqual({ ok: true });
    expect(ctx.record().wabaId).toBeNull();
  });
});
