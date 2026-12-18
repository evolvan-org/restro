import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { OnboardRazorpayRouteAccount } from '@rms/api-contract';
import type { RestaurantRazorpayRouteAccount } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import { FakeRazorpayGateway } from './fake-razorpay.gateway';
import type { GatewayTransaction } from './payment-gateway.repository';
import { RazorpayHttpGateway } from './razorpay-http.gateway';
import type { RazorpaySettingsRepository } from './razorpay-settings.repository';
import { RazorpaySettingsService, routeAccountReady } from './razorpay-settings.service';

const owner = { restaurantId: 'r1', userId: 'u1', isOwner: true } as Actor;
const manager = { restaurantId: 'r1', userId: 'u2', isOwner: false } as Actor;

function routeAccount(
  over: Partial<RestaurantRazorpayRouteAccount> = {},
): RestaurantRazorpayRouteAccount {
  return {
    restaurantId: 'r1',
    accountId: 'acc_restaurant1',
    source: 'ONBOARDED',
    stakeholderId: null,
    productId: null,
    activationStatus: null,
    requirements: null,
    enabled: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

const onboarding: OnboardRazorpayRouteAccount = {
  business: {
    legalName: 'Spice Room LLP',
    type: 'llp',
    email: 'owner@example.com',
    phone: '9876543210',
    contactName: 'Asha Rao',
    pan: 'AAAFS1234K',
    address: {
      street1: '12 MG Road',
      city: 'Bengaluru',
      state: 'KARNATAKA',
      postalCode: '560001',
    },
  },
  stakeholder: { name: 'Asha Rao', email: 'asha@example.com', pan: 'ABCPR1234K' },
  bank: { accountNumber: '1234567890', ifsc: 'HDFC0001234', beneficiaryName: 'Spice Room LLP' },
  acceptTerms: true,
};

function setup(env: Record<string, string> = {}) {
  let account: RestaurantRazorpayRouteAccount | null = null;
  let mode: 'OWN_ACCOUNT' | 'ROUTE' = 'OWN_ACCOUNT';
  const repository = {
    findCurrent: jest.fn().mockResolvedValue(null),
    findVersion: jest.fn().mockResolvedValue(null),
    findMode: jest.fn(async () => mode),
    setMode: jest.fn(async (_r: string, next: typeof mode) => {
      mode = next;
    }),
    findRouteAccount: jest.fn(async () => account),
    findRouteAccountByAccountId: jest.fn(async (id: string) =>
      account?.accountId === id ? account : null,
    ),
    replaceRouteAccount: jest.fn(
      async (_r: string, data: Pick<RestaurantRazorpayRouteAccount, 'accountId' | 'source'>) => {
        account = routeAccount(data);
        return account;
      },
    ),
    updateRouteAccount: jest.fn(
      async (_r: string, data: Partial<RestaurantRazorpayRouteAccount>) => {
        account = { ...account!, ...data };
        return account;
      },
    ),
    deleteRouteAccount: jest.fn(async () => {
      account = null;
    }),
  };
  const values: Record<string, string> = { NODE_ENV: 'test', RAZORPAY_PROVIDER: 'fake', ...env };
  const config = {
    get: (key: string, fallback?: string) => values[key] ?? fallback,
  } as unknown as ConfigService;
  const service = new RazorpaySettingsService(
    repository as unknown as RazorpaySettingsRepository,
    config,
  );
  return {
    service,
    repository,
    setAccount: (next: RestaurantRazorpayRouteAccount | null) => {
      account = next;
    },
    setMode: (next: typeof mode) => {
      mode = next;
    },
  };
}

describe('routeAccountReady', () => {
  it('needs Razorpay activation for an onboarded account', () => {
    expect(routeAccountReady(routeAccount({ activationStatus: 'under_review' }))).toBe(false);
    expect(routeAccountReady(routeAccount({ activationStatus: 'activated' }))).toBe(true);
  });

  it('trusts a linked account entered by ID unless Razorpay suspended it', () => {
    expect(routeAccountReady(routeAccount({ source: 'LINKED' }))).toBe(true);
    expect(
      routeAccountReady(routeAccount({ source: 'LINKED', activationStatus: 'suspended' })),
    ).toBe(false);
  });
});

describe('RazorpaySettingsService (Route)', () => {
  it('lets only the Account Owner change the payment mode', async () => {
    const { service } = setup();
    await expect(service.setMode(manager, 'ROUTE')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('offers Route only when Restro’s platform account is configured (or fake in dev)', async () => {
    const { service } = setup({ NODE_ENV: 'production', RAZORPAY_PROVIDER: 'razorpay' });
    expect((await service.read(owner)).route.available).toBe(false);
    await expect(service.setMode(owner, 'ROUTE')).rejects.toBeInstanceOf(BadRequestException);

    const configured = setup({
      NODE_ENV: 'production',
      RAZORPAY_PROVIDER: 'razorpay',
      RAZORPAY_ROUTE_KEY_ID: 'rzp_live_platform',
      RAZORPAY_ROUTE_KEY_SECRET: 'secret',
      RAZORPAY_ROUTE_WEBHOOK_SECRET: 'hook',
      RAZORPAY_ROUTE_PLATFORM_FEE_PERCENT: '1.5',
    });
    const view = await configured.service.read(owner);
    expect(view.route).toMatchObject({ available: true, platformFeePercent: '1.5' });
    expect(configured.service.routeWebhookSecret()).toBe('hook');
  });

  it('pays through Route only when the account is enabled and ready', async () => {
    const { service, setAccount, setMode } = setup();
    setMode('ROUTE');
    setAccount(routeAccount({ activationStatus: 'activated', enabled: false }));
    expect(await service.active('r1')).toBeNull();

    setAccount(routeAccount({ activationStatus: 'activated', enabled: true }));
    const active = await service.active('r1');
    expect(active?.route?.accountId).toBe('acc_restaurant1');
    expect(active?.route?.feePercent.toString()).toBe('0');
    expect(active?.credentialId).toBeNull();
  });

  it('does not fall back to the restaurant’s own keys while in Route mode', async () => {
    const { service, repository, setMode } = setup();
    setMode('ROUTE');
    repository.findCurrent.mockResolvedValue({ id: 'c1', enabled: true });
    expect(await service.active('r1')).toBeNull();
    expect(repository.findCurrent).not.toHaveBeenCalled();
  });

  it('verifies Route payments with the platform gateway', async () => {
    const { service } = setup({
      RAZORPAY_ROUTE_KEY_ID: 'rzp_test_platform',
      RAZORPAY_ROUTE_KEY_SECRET: 'secret',
      RAZORPAY_ROUTE_WEBHOOK_SECRET: 'hook',
    });
    const gateway = await service.forTransaction({
      provider: 'razorpay',
      routeAccountId: 'acc_restaurant1',
      razorpayCredentialId: null,
      restaurantId: 'r1',
    } as GatewayTransaction);
    expect(gateway).toBeInstanceOf(RazorpayHttpGateway);
    expect(gateway?.keyId).toBe('rzp_test_platform');
  });

  it('onboards in order: account, stakeholder, Route product, then bank details', async () => {
    const { service } = setup();
    const createAccount = jest.spyOn(FakeRazorpayGateway.prototype, 'createAccount');
    const view = await service.onboardRouteAccount(owner, onboarding);
    expect(createAccount).toHaveBeenCalledWith(
      expect.objectContaining({ businessType: 'llp', notes: { restaurant_id: 'r1' } }),
    );
    expect(view.route.account).toMatchObject({
      source: 'ONBOARDED',
      activationStatus: 'activated',
      ready: true,
      enabled: false,
    });
    createAccount.mockRestore();
  });

  it('resumes onboarding without creating the account or stakeholder again', async () => {
    const { service, setAccount } = setup();
    setAccount(routeAccount({ stakeholderId: 'sth_1', productId: 'acc_prd_1' }));
    const createAccount = jest.spyOn(FakeRazorpayGateway.prototype, 'createAccount');
    const createStakeholder = jest.spyOn(FakeRazorpayGateway.prototype, 'createStakeholder');
    const settle = jest.spyOn(FakeRazorpayGateway.prototype, 'updateRouteSettlement');
    await service.onboardRouteAccount(owner, onboarding);
    expect(createAccount).not.toHaveBeenCalled();
    expect(createStakeholder).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledWith('acc_restaurant1', 'acc_prd_1', onboarding.bank);
    jest.restoreAllMocks();
  });

  it('refuses to onboard over a linked or activated account', async () => {
    const { service, setAccount } = setup();
    setAccount(routeAccount({ source: 'LINKED' }));
    await expect(service.onboardRouteAccount(owner, onboarding)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('shows Razorpay’s own message when it rejects the details', async () => {
    const { service } = setup();
    const { RazorpayGatewayError } = await import('./razorpay.gateway');
    jest
      .spyOn(FakeRazorpayGateway.prototype, 'createAccount')
      .mockRejectedValue(new RazorpayGatewayError('Razorpay: Invalid PAN', 400));
    await expect(service.onboardRouteAccount(owner, onboarding)).rejects.toThrow(
      'Razorpay: Invalid PAN',
    );
    jest.restoreAllMocks();
  });

  it('links an existing account by ID, starting disabled', async () => {
    const { service } = setup();
    const view = await service.linkRouteAccount(owner, 'acc_existing1');
    expect(view.route.account).toMatchObject({
      accountId: 'acc_existing1',
      source: 'LINKED',
      enabled: false,
      ready: true,
    });
  });

  it('refuses a suspended linked account', async () => {
    const { service } = setup();
    jest
      .spyOn(FakeRazorpayGateway.prototype, 'fetchAccount')
      .mockResolvedValue({ id: 'acc_existing1', status: 'suspended' });
    await expect(service.linkRouteAccount(owner, 'acc_existing1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    jest.restoreAllMocks();
  });

  it('cannot enable Route before Razorpay activates the account', async () => {
    const { service, setAccount } = setup();
    setAccount(routeAccount({ activationStatus: 'under_review' }));
    await expect(service.setRouteEnabled(owner, true)).rejects.toBeInstanceOf(BadRequestException);
    setAccount(routeAccount({ activationStatus: 'activated' }));
    const view = await service.setRouteEnabled(owner, true);
    expect(view.route.account?.enabled).toBe(true);
  });

  it('applies activation webhooks only to the matching product', async () => {
    const { service, setAccount, repository } = setup();
    setAccount(routeAccount({ productId: 'acc_prd_1' }));
    expect(
      await service.applyRouteProductEvent('acc_restaurant1', {
        id: 'acc_prd_other',
        activationStatus: 'activated',
        requirements: [],
      }),
    ).toBeNull();
    await service.applyRouteProductEvent('acc_restaurant1', {
      id: 'acc_prd_1',
      activationStatus: 'activated',
      requirements: [],
    });
    expect(repository.updateRouteAccount).toHaveBeenCalledWith('r1', {
      productId: 'acc_prd_1',
      activationStatus: 'activated',
      requirements: [],
    });
  });
});
