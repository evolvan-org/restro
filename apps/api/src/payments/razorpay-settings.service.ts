import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type RestaurantRazorpaySettings,
  type UpdateRestaurantRazorpaySettings,
} from '@rms/api-contract';
import type { RestaurantRazorpayCredential } from '@rms/db';

import type { Actor } from '../common/auth/authenticated-request';
import { FakeRazorpayGateway } from './fake-razorpay.gateway';
import type { GatewayTransaction } from './payment-gateway.repository';
import { type RazorpayGateway, RazorpayGatewayError } from './razorpay.gateway';
import { RazorpayHttpGateway } from './razorpay-http.gateway';
import { RazorpaySettingsRepository } from './razorpay-settings.repository';

export type RestaurantGateway = {
  gateway: RazorpayGateway;
  credentialId: string | null;
};

@Injectable()
export class RazorpaySettingsService {
  private readonly fakeGateway = new FakeRazorpayGateway();
  private readonly encryptionKey: Buffer | undefined;

  constructor(
    private readonly repository: RazorpaySettingsRepository,
    private readonly config: ConfigService,
  ) {
    const key = config.get<string>('RAZORPAY_ENCRYPTION_KEY');
    this.encryptionKey = key ? Buffer.from(key, 'hex') : undefined;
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
  // Choosing the gateway for a payment

  async active(restaurantId: string): Promise<RestaurantGateway | null> {
    const current = await this.repository.findCurrent(restaurantId);
    if (current) {
      return current.enabled && this.encryptionKey
        ? { gateway: this.realGateway(current), credentialId: current.id }
        : null;
    }
    return this.fakeAllowed() ? { gateway: this.fakeGateway, credentialId: null } : null;
  }

  async forTransaction(transaction: GatewayTransaction): Promise<RazorpayGateway | null> {
    if (transaction.provider === 'fake') {
      const current = await this.repository.findCurrent(transaction.restaurantId);
      return !current && this.fakeAllowed() ? this.fakeGateway : null;
    }
    // Payments once collected through Restro's own account (Route, removed) have no credential.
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

  // ---------------------------------------------------------------------------

  private async view(actor: Actor): Promise<RestaurantRazorpaySettings> {
    const credential = await this.repository.findCurrent(actor.restaurantId);
    return {
      enabled: Boolean(credential?.enabled && this.encryptionKey),
      keyId: credential?.keyId ?? null,
      canEdit: actor.isOwner,
      storageAvailable: Boolean(this.encryptionKey),
      webhookPath: `/webhooks/razorpay/${actor.restaurantId}`,
    };
  }

  private requireOwner(actor: Actor): void {
    if (!actor.isOwner) {
      throw new ForbiddenException('Only the Account Owner can change Razorpay settings');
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
