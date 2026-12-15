import { randomBytes } from 'node:crypto';

import type {
  GatewayPaymentState,
  RazorpayGateway,
  RazorpayRouteApi,
  RouteProductConfig,
} from './razorpay.gateway';

const id = (prefix: string): string => `${prefix}_fake${randomBytes(7).toString('hex')}`;

/**
 * Stands in for Razorpay in local dev, CI and tests: ids look real, nothing leaves the process,
 * and signatures use fixed secrets so the same verification code runs as in production. Fake Route
 * accounts activate at once so the whole flow can be tried locally.
 */
export class FakeRazorpayGateway implements RazorpayGateway, RazorpayRouteApi {
  readonly provider = 'fake' as const;
  readonly keyId = 'rzp_test_fake';
  private readonly links = new Map<string, GatewayPaymentState>();

  constructor(
    readonly keySecret = 'fake_key_secret',
    readonly webhookSecret = 'fake_webhook_secret',
  ) {}

  createOrder(): Promise<{ id: string }> {
    return Promise.resolve({ id: id('order') });
  }

  createPaymentLink(): Promise<{ id: string; shortUrl: string }> {
    const linkId = id('plink');
    this.links.set(linkId, { status: 'pending' });
    return Promise.resolve({ id: linkId, shortUrl: `https://rzp.io/fake/${linkId.slice(-10)}` });
  }

  cancelPaymentLink(linkId: string): Promise<void> {
    this.links.set(linkId, { status: 'cancelled' });
    return Promise.resolve();
  }

  fetchPaymentLink(linkId: string): Promise<GatewayPaymentState> {
    return Promise.resolve(this.links.get(linkId) ?? { status: 'pending' });
  }

  fetchOrderPayment(): Promise<GatewayPaymentState> {
    return Promise.resolve({ status: 'pending' });
  }

  newPaymentId(): string {
    return id('pay');
  }

  fetchAccount(accountId: string): Promise<{ id: string; status: string }> {
    return Promise.resolve({ id: accountId, status: 'created' });
  }

  createAccount(): Promise<{ id: string }> {
    return Promise.resolve({ id: id('acc') });
  }

  createStakeholder(): Promise<{ id: string }> {
    return Promise.resolve({ id: id('sth') });
  }

  requestRouteProduct(): Promise<RouteProductConfig> {
    return Promise.resolve({ id: id('acc_prd'), activationStatus: 'requested', requirements: [] });
  }

  updateRouteSettlement(_accountId: string, productId: string): Promise<RouteProductConfig> {
    return Promise.resolve({ id: productId, activationStatus: 'activated', requirements: [] });
  }

  fetchRouteProduct(_accountId: string, productId: string): Promise<RouteProductConfig> {
    return Promise.resolve({ id: productId, activationStatus: 'activated', requirements: [] });
  }
}
