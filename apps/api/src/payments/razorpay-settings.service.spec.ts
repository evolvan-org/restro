import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { RestaurantRazorpayCredential } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import { FakeRazorpayGateway } from './fake-razorpay.gateway';
import type { GatewayTransaction } from './payment-gateway.repository';
import type { RazorpaySettingsRepository } from './razorpay-settings.repository';
import { RazorpaySettingsService } from './razorpay-settings.service';

const owner = { restaurantId: 'r1', userId: 'u1', isOwner: true } as Actor;
const manager = { restaurantId: 'r1', userId: 'u2', isOwner: false } as Actor;
const credentials = {
  keyId: 'rzp_test_restaurant',
  keySecret: 'restaurant-secret',
  webhookSecret: 'restaurant-hook',
};
const WITH_KEY = { RAZORPAY_ENCRYPTION_KEY: 'ab'.repeat(32) };

/** Keeps saved credentials in memory, so tests cover the real encryption round trip. */
function setup(env: Record<string, string> = WITH_KEY) {
  const saved: RestaurantRazorpayCredential[] = [];
  const current = () => saved.find((row) => row.isCurrent) ?? null;
  const repository = {
    findCurrent: async () => current(),
    findVersion: async (restaurantId: string, id: string) =>
      saved.find((row) => row.restaurantId === restaurantId && row.id === id) ?? null,
    update: async (
      restaurantId: string,
      enabled: boolean,
      next?: Pick<RestaurantRazorpayCredential, 'id' | 'keyId' | 'encryptedSecrets'>,
    ) => {
      const previous = current();
      if (!next) return previous && Object.assign(previous, { enabled });
      if (previous) Object.assign(previous, { isCurrent: false, enabled: false });
      saved.push({ ...next, restaurantId, enabled, isCurrent: true });
      return current();
    },
  };
  const values: Record<string, string> = { NODE_ENV: 'test', RAZORPAY_PROVIDER: 'fake', ...env };
  const service = new RazorpaySettingsService(
    repository as unknown as RazorpaySettingsRepository,
    {
      get: (key: string, fallback?: string) => values[key] ?? fallback,
    } as unknown as ConfigService,
  );
  return { service, saved };
}

describe('RazorpaySettingsService', () => {
  beforeEach(() => {
    jest.spyOn(global, 'fetch').mockImplementation(async () => Response.json({ items: [] }));
  });
  afterEach(() => jest.restoreAllMocks());

  it('takes payments with the restaurant’s own keys once they are saved and enabled', async () => {
    const { service, saved } = setup();
    await service.update(owner, { enabled: false, credentials });
    expect(await service.active('r1')).toBeNull();

    const view = await service.update(owner, { enabled: true });
    expect(view).toEqual({
      enabled: true,
      keyId: credentials.keyId,
      canEdit: true,
      storageAvailable: true,
      webhookPath: '/webhooks/razorpay/r1',
    });
    const active = await service.active('r1');
    expect(active?.credentialId).toBe(saved[0]?.id);
    expect(active?.gateway).toMatchObject({ provider: 'razorpay', ...credentials });
    expect(await service.currentWebhookSecret('r1')).toBe(credentials.webhookSecret);
  });

  it('stores the secrets encrypted', async () => {
    const { service, saved } = setup();
    await service.update(owner, { enabled: true, credentials });
    const stored = Buffer.from(saved[0]?.encryptedSecrets ?? '', 'base64').toString('latin1');
    expect(stored).not.toContain(credentials.keySecret);
    expect(stored).not.toContain(credentials.webhookSecret);
  });

  it('lets only the Account Owner change the keys', async () => {
    await expect(
      setup().service.update(manager, { enabled: true, credentials }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses keys Razorpay rejects, and enabling without any', async () => {
    const { service, saved } = setup();
    await expect(service.update(owner, { enabled: true })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    jest
      .spyOn(global, 'fetch')
      .mockImplementation(async () =>
        Response.json({ error: { description: 'Authentication failed' } }, { status: 401 }),
      );
    await expect(service.update(owner, { enabled: true, credentials })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(saved).toHaveLength(0);
  });

  it('cannot save keys without RAZORPAY_ENCRYPTION_KEY', async () => {
    const { service } = setup({});
    expect((await service.read(owner)).storageAvailable).toBe(false);
    await expect(service.update(owner, { enabled: true, credentials })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('uses fake payments only outside production, before keys are saved', async () => {
    expect((await setup().service.active('r1'))?.gateway).toBeInstanceOf(FakeRazorpayGateway);
    expect(await setup({ ...WITH_KEY, NODE_ENV: 'production' }).service.active('r1')).toBeNull();
    expect(
      await setup({ ...WITH_KEY, RAZORPAY_PROVIDER: 'razorpay' }).service.active('r1'),
    ).toBeNull();
  });

  it('keeps using the keys a payment was started with after they are replaced', async () => {
    const { service, saved } = setup();
    await service.update(owner, { enabled: true, credentials });
    const payment = {
      provider: 'razorpay',
      restaurantId: 'r1',
      razorpayCredentialId: saved[0]?.id,
    } as GatewayTransaction;
    await service.update(owner, {
      enabled: true,
      credentials: { ...credentials, keyId: 'rzp_test_new' },
    });
    expect((await service.forTransaction(payment))?.keyId).toBe(credentials.keyId);
  });

  it('has no gateway for payments once collected through Restro (Route)', async () => {
    const { service } = setup();
    await service.update(owner, { enabled: true, credentials });
    expect(
      await service.forTransaction({
        provider: 'razorpay',
        restaurantId: 'r1',
        razorpayCredentialId: null,
      } as GatewayTransaction),
    ).toBeNull();
  });
});
