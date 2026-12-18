import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type OnboardRazorpayRouteAccount,
  type RazorpayPaymentMode,
  type RazorpayRouteAccount,
  type RazorpayRouteRequirement,
  razorpayRouteRequirementSchema,
  type RestaurantRazorpaySettings,
  type UpdateRestaurantRazorpaySettings,
} from '@rms/api-contract';
import {
  Prisma,
  type RestaurantRazorpayCredential,
  type RestaurantRazorpayRouteAccount,
} from '@rms/db';
import { z } from 'zod';

import type { Actor } from '../common/auth/authenticated-request';
import { FakeRazorpayGateway } from './fake-razorpay.gateway';
import type { GatewayTransaction } from './payment-gateway.repository';
import {
  type RazorpayGateway,
  RazorpayGatewayError,
  type RazorpayRouteApi,
  type RouteProductConfig,
} from './razorpay.gateway';
import { RazorpayHttpGateway } from './razorpay-http.gateway';
import { RazorpaySettingsRepository } from './razorpay-settings.repository';

/** Route: where the money goes and what Restro keeps. */
export type RouteTarget = { accountId: string; feePercent: Prisma.Decimal };

export type RestaurantGateway = {
  gateway: RazorpayGateway;
  credentialId: string | null;
  /** Set when the payment is collected by Restro's platform account and transferred (Route). */
  route: RouteTarget | null;
};

const requirementsSchema = z.array(razorpayRouteRequirementSchema);

/** A Route account can take payments once Razorpay activated it (or it was linked by ID). */
export function routeAccountReady(account: RestaurantRazorpayRouteAccount): boolean {
  if (account.activationStatus === 'suspended') return false;
  return account.source === 'LINKED' || account.activationStatus === 'activated';
}

@Injectable()
export class RazorpaySettingsService {
  private readonly logger = new Logger(RazorpaySettingsService.name);
  private readonly fakeGateway = new FakeRazorpayGateway();
  private readonly encryptionKey: Buffer | undefined;
  /** Restro's platform account for Route; null when not configured. */
  private readonly platformGateway: RazorpayHttpGateway | null;
  private readonly platformFeePercent: Prisma.Decimal;

  constructor(
    private readonly repository: RazorpaySettingsRepository,
    private readonly config: ConfigService,
  ) {
    const key = config.get<string>('RAZORPAY_ENCRYPTION_KEY');
    this.encryptionKey = key ? Buffer.from(key, 'hex') : undefined;
    const routeKeyId = config.get<string>('RAZORPAY_ROUTE_KEY_ID');
    const routeKeySecret = config.get<string>('RAZORPAY_ROUTE_KEY_SECRET');
    const routeWebhookSecret = config.get<string>('RAZORPAY_ROUTE_WEBHOOK_SECRET');
    this.platformGateway =
      routeKeyId && routeKeySecret && routeWebhookSecret
        ? new RazorpayHttpGateway(routeKeyId, routeKeySecret, routeWebhookSecret)
        : null;
    this.platformFeePercent = new Prisma.Decimal(
      config.get<string>('RAZORPAY_ROUTE_PLATFORM_FEE_PERCENT') ?? '0',
    );
  }

  async read(actor: Actor): Promise<RestaurantRazorpaySettings> {
    return this.view(actor);
  }

  async update(
    actor: Actor,
    input: UpdateRestaurantRazorpaySettings,
  ): Promise<RestaurantRazorpaySettings> {
    this.requireOwner(actor);
    if (input.enabled || input.credentials) this.requireEncryptionKey();
    const credentials = input.credentials
      ? await this.prepareCredentials(actor.restaurantId, input.credentials)
      : undefined;
    const saved = await this.repository.update(actor.restaurantId, input.enabled, credentials);
    if (input.enabled && !saved) {
      throw new BadRequestException('Save your Razorpay credentials before enabling payments');
    }
    return this.view(actor);
  }

  // ---------------------------------------------------------------------------
  // Mode and Route setup (Account Owner only)

  async setMode(actor: Actor, mode: RazorpayPaymentMode): Promise<RestaurantRazorpaySettings> {
    this.requireOwner(actor);
    if (mode === 'ROUTE' && !this.routeAvailable()) {
      throw new BadRequestException('Payments through Restro aren’t available yet');
    }
    await this.repository.setMode(actor.restaurantId, mode);
    return this.view(actor);
  }

  /** Uses a linked account that was created in the Razorpay Dashboard. */
  async linkRouteAccount(actor: Actor, accountId: string): Promise<RestaurantRazorpaySettings> {
    this.requireOwner(actor);
    const api = this.requireRouteApi();
    const account = await this.callRoute(() => api.fetchAccount(accountId));
    if (account.status === 'suspended') {
      throw new BadRequestException('Razorpay has suspended this linked account');
    }
    await this.saveRouteAccount(actor.restaurantId, { accountId, source: 'LINKED' });
    return this.view(actor);
  }

  /**
   * Creates the linked account in-app. Safe to resend after a failure: steps Razorpay already
   * completed (account, stakeholder, product) are reused, and the bank details are sent again.
   */
  async onboardRouteAccount(
    actor: Actor,
    input: OnboardRazorpayRouteAccount,
  ): Promise<RestaurantRazorpaySettings> {
    this.requireOwner(actor);
    const api = this.requireRouteApi();
    let current = await this.repository.findRouteAccount(actor.restaurantId);
    if (current && (current.source === 'LINKED' || current.activationStatus === 'activated')) {
      throw new ConflictException('Disconnect the current Route account before onboarding again');
    }

    if (!current) {
      const account = await this.callRoute(() =>
        api.createAccount({
          email: input.business.email,
          phone: input.business.phone,
          legalBusinessName: input.business.legalName,
          customerFacingBusinessName: input.business.displayName,
          businessType: input.business.type,
          contactName: input.business.contactName,
          pan: input.business.pan,
          gst: input.business.gst,
          address: input.business.address,
          notes: { restaurant_id: actor.restaurantId },
        }),
      );
      current = await this.saveRouteAccount(actor.restaurantId, {
        accountId: account.id,
        source: 'ONBOARDED',
      });
    }
    const accountId = current.accountId;

    if (!current.stakeholderId) {
      const stakeholder = await this.callRoute(() =>
        api.createStakeholder(accountId, input.stakeholder),
      );
      current = await this.repository.updateRouteAccount(actor.restaurantId, {
        stakeholderId: stakeholder.id,
      });
    }

    let productId = current.productId;
    if (!productId) {
      const product = await this.callRoute(() => api.requestRouteProduct(accountId));
      await this.saveProduct(actor.restaurantId, product);
      productId = product.id;
    }

    const product = await this.callRoute(() =>
      api.updateRouteSettlement(accountId, productId, input.bank),
    );
    await this.saveProduct(actor.restaurantId, product);
    return this.view(actor);
  }

  /** Re-reads activation from Razorpay (webhooks also keep it current). */
  async refreshRoute(actor: Actor): Promise<RestaurantRazorpaySettings> {
    this.requireOwner(actor);
    const current = await this.requireRouteAccount(actor.restaurantId);
    const api = this.requireRouteApi();
    if (current.productId) {
      const productId = current.productId;
      const product = await this.callRoute(() =>
        api.fetchRouteProduct(current.accountId, productId),
      );
      await this.saveProduct(actor.restaurantId, product);
    } else {
      const account = await this.callRoute(() => api.fetchAccount(current.accountId));
      await this.repository.updateRouteAccount(actor.restaurantId, {
        activationStatus: account.status === 'suspended' ? 'suspended' : null,
      });
    }
    return this.view(actor);
  }

  async setRouteEnabled(actor: Actor, enabled: boolean): Promise<RestaurantRazorpaySettings> {
    this.requireOwner(actor);
    const current = await this.requireRouteAccount(actor.restaurantId);
    if (enabled && !routeAccountReady(current)) {
      throw new BadRequestException('Razorpay hasn’t activated this Route account yet');
    }
    await this.repository.updateRouteAccount(actor.restaurantId, { enabled });
    return this.view(actor);
  }

  /** Forgets the Route account. Payments already made keep their transfer records. */
  async disconnectRoute(actor: Actor): Promise<RestaurantRazorpaySettings> {
    this.requireOwner(actor);
    await this.repository.deleteRouteAccount(actor.restaurantId);
    return this.view(actor);
  }

  /** Webhook `product.route.*`: keeps activation current without the owner refreshing. */
  async applyRouteProductEvent(
    accountId: string,
    product: RouteProductConfig,
  ): Promise<{ restaurantId: string } | null> {
    const account = await this.repository.findRouteAccountByAccountId(accountId);
    if (!account || (account.productId && account.productId !== product.id)) return null;
    await this.saveProduct(account.restaurantId, product);
    return { restaurantId: account.restaurantId };
  }

  // ---------------------------------------------------------------------------
  // Choosing the gateway for a payment

  async active(restaurantId: string): Promise<RestaurantGateway | null> {
    const mode = await this.repository.findMode(restaurantId);
    if (mode === 'ROUTE') {
      const account = await this.repository.findRouteAccount(restaurantId);
      const gateway = this.routeGateway();
      if (!account?.enabled || !routeAccountReady(account) || !gateway) return null;
      return {
        gateway,
        credentialId: null,
        route: { accountId: account.accountId, feePercent: this.platformFeePercent },
      };
    }
    const current = await this.repository.findCurrent(restaurantId);
    if (current) {
      return current.enabled && this.encryptionKey
        ? { gateway: this.realGateway(current), credentialId: current.id, route: null }
        : null;
    }
    return this.fakeAllowed()
      ? { gateway: this.fakeGateway, credentialId: null, route: null }
      : null;
  }

  async forTransaction(transaction: GatewayTransaction): Promise<RazorpayGateway | null> {
    if (transaction.routeAccountId) {
      if (transaction.provider === 'fake') return this.fakeAllowed() ? this.fakeGateway : null;
      return this.platformGateway;
    }
    if (transaction.provider === 'fake') {
      const current = await this.repository.findCurrent(transaction.restaurantId);
      return !current && this.fakeAllowed() ? this.fakeGateway : null;
    }
    if (!transaction.razorpayCredentialId) return null;
    const credential = await this.repository.findVersion(
      transaction.restaurantId,
      transaction.razorpayCredentialId,
    );
    return credential ? this.realGateway(credential) : null;
  }

  async currentWebhookSecret(restaurantId: string): Promise<string | null> {
    const current = await this.repository.findCurrent(restaurantId);
    return current ? this.realGateway(current).webhookSecret : null;
  }

  /** Secret for Restro's platform webhook (Route payments, transfers, activation). */
  routeWebhookSecret(): string | null {
    return this.routeGateway()?.webhookSecret ?? null;
  }

  // ---------------------------------------------------------------------------

  private async view(actor: Actor): Promise<RestaurantRazorpaySettings> {
    const [mode, credential, routeAccount] = await Promise.all([
      this.repository.findMode(actor.restaurantId),
      this.repository.findCurrent(actor.restaurantId),
      this.repository.findRouteAccount(actor.restaurantId),
    ]);
    return {
      mode,
      enabled: Boolean(credential?.enabled && this.encryptionKey),
      keyId: credential?.keyId ?? null,
      canEdit: actor.isOwner,
      storageAvailable: Boolean(this.encryptionKey),
      webhookPath: `/webhooks/razorpay/${actor.restaurantId}`,
      route: {
        available: this.routeAvailable(),
        platformFeePercent: this.platformFeePercent.toString(),
        account: routeAccount ? toRouteAccount(routeAccount) : null,
      },
    };
  }

  private async saveRouteAccount(
    restaurantId: string,
    data: Pick<RestaurantRazorpayRouteAccount, 'accountId' | 'source'>,
  ): Promise<RestaurantRazorpayRouteAccount> {
    try {
      return await this.repository.replaceRouteAccount(restaurantId, data);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('This linked account is already used by another restaurant');
      }
      throw error;
    }
  }

  private async saveProduct(restaurantId: string, product: RouteProductConfig): Promise<void> {
    await this.repository.updateRouteAccount(restaurantId, {
      productId: product.id,
      activationStatus: product.activationStatus.slice(0, 32),
      requirements: product.requirements,
    });
  }

  private async requireRouteAccount(restaurantId: string): Promise<RestaurantRazorpayRouteAccount> {
    const current = await this.repository.findRouteAccount(restaurantId);
    if (!current) throw new BadRequestException('Connect a Route account first');
    return current;
  }

  private requireOwner(actor: Actor): void {
    if (!actor.isOwner) {
      throw new ForbiddenException('Only the Account Owner can change Razorpay settings');
    }
  }

  private routeGateway(): RazorpayGateway | null {
    if (this.platformGateway) return this.platformGateway;
    return this.fakeAllowed() ? this.fakeGateway : null;
  }

  private routeAvailable(): boolean {
    return this.routeGateway() !== null;
  }

  private requireRouteApi(): RazorpayRouteApi {
    if (this.platformGateway) return this.platformGateway;
    if (this.fakeAllowed()) return this.fakeGateway;
    throw new ServiceUnavailableException('Payments through Restro aren’t available yet');
  }

  /** Razorpay rejects bad details with 4xx: show its message. Anything else is a retry. */
  private async callRoute<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof RazorpayGatewayError) {
        const status = error.statusCode ?? 0;
        if (status >= 400 && status < 500) throw new BadRequestException(error.message);
        this.logger.warn(`Razorpay Route call failed (${status || 'network'})`);
      }
      throw new ServiceUnavailableException('Couldn’t reach Razorpay. Try again.');
    }
  }

  private fakeAllowed(): boolean {
    return (
      this.config.get<string>('NODE_ENV') !== 'production' &&
      this.config.get<string>('RAZORPAY_PROVIDER', 'fake') === 'fake'
    );
  }

  private requireEncryptionKey(): Buffer {
    if (!this.encryptionKey) {
      throw new ServiceUnavailableException('Razorpay credential storage is unavailable');
    }
    return this.encryptionKey;
  }

  private async prepareCredentials(
    restaurantId: string,
    credentials: NonNullable<UpdateRestaurantRazorpaySettings['credentials']>,
  ): Promise<Pick<RestaurantRazorpayCredential, 'id' | 'keyId' | 'encryptedSecrets'>> {
    const { keyId, keySecret, webhookSecret } = credentials;
    const gateway = new RazorpayHttpGateway(keyId, keySecret, webhookSecret);
    try {
      await gateway.checkCredentials();
    } catch (error) {
      if (
        error instanceof RazorpayGatewayError &&
        [400, 401, 403].includes(error.statusCode ?? 0)
      ) {
        throw new BadRequestException('Razorpay could not authenticate the Key ID and Key Secret');
      }
      throw new ServiceUnavailableException('Could not check the Razorpay credentials. Try again.');
    }
    const id = randomUUID();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.requireEncryptionKey(), iv);
    cipher.setAAD(Buffer.from(`${restaurantId}:${id}:${keyId}`));
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify({ keySecret, webhookSecret }), 'utf8'),
      cipher.final(),
    ]);
    return {
      id,
      keyId,
      encryptedSecrets: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64'),
    };
  }

  private realGateway(credential: RestaurantRazorpayCredential): RazorpayHttpGateway {
    const key = this.requireEncryptionKey();
    try {
      const encrypted = Buffer.from(credential.encryptedSecrets, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12));
      decipher.setAAD(
        Buffer.from(`${credential.restaurantId}:${credential.id}:${credential.keyId}`),
      );
      decipher.setAuthTag(encrypted.subarray(12, 28));
      const plaintext = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
      const { keySecret, webhookSecret } = JSON.parse(plaintext.toString('utf8')) as {
        keySecret: string;
        webhookSecret: string;
      };
      return new RazorpayHttpGateway(credential.keyId, keySecret, webhookSecret);
    } catch {
      throw new ServiceUnavailableException('Could not read the saved Razorpay credentials');
    }
  }
}

function toRouteAccount(account: RestaurantRazorpayRouteAccount): RazorpayRouteAccount {
  const requirements: RazorpayRouteRequirement[] =
    requirementsSchema.safeParse(account.requirements).data ?? [];
  return {
    accountId: account.accountId,
    source: account.source,
    activationStatus: account.activationStatus,
    requirements,
    enabled: account.enabled,
    ready: routeAccountReady(account),
  };
}
