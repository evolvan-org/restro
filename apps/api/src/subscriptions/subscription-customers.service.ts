import { Inject, Injectable, Logger } from '@nestjs/common';

import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { PLATFORM_PAYMENT_GATEWAY, type PlatformPaymentGateway } from './platform-payment.gateway';
import { SubscriptionsRepository } from './subscriptions.repository';

/** How long after the plan was picked a customer that couldn't be created is tried again on its own. */
const RETRY_FOR_MS = 24 * 60 * 60_000;

/** A restaurant becomes a customer in Restro's Razorpay account when it picks a plan, paying or not. */
@Injectable()
export class SubscriptionCustomersService {
  private readonly logger = new Logger(SubscriptionCustomersService.name);

  constructor(
    private readonly repository: SubscriptionsRepository,
    @Inject(PLATFORM_PAYMENT_GATEWAY) private readonly gateway: PlatformPaymentGateway | null,
  ) {}

  /** Never throws: neither picking a plan nor a payment may fail because of this. */
  async ensure(restaurantId: string): Promise<void> {
    const { gateway } = this;
    // A made-up ID would stop the real customer from being created later.
    if (gateway?.provider !== 'razorpay') return;
    try {
      const found = await this.repository.findCustomer(restaurantId);
      const owner = found?.users[0];
      if (!owner || !found.subscription?.planChosenAt || found.subscription.gatewayCustomerId)
        return;
      const { id } = await gateway.createCustomer({
        name: customerName(found.name),
        email: owner.email,
        phone: owner.phone,
        notes: { restaurantId },
      });
      await this.repository.saveCustomer(restaurantId, id);
    } catch (error) {
      this.logger.error('Unable to create the Razorpay customer', {
        restaurantId,
        ...errorDiagnostics(error),
      });
    }
  }

  async createMissing(now: Date): Promise<void> {
    if (this.gateway?.provider !== 'razorpay') return;
    const since = new Date(now.getTime() - RETRY_FOR_MS);
    for (const restaurantId of await this.repository.findWithoutCustomer(since)) {
      await this.ensure(restaurantId);
    }
  }
}

/** Razorpay takes 3 to 100 plain characters. */
function customerName(name: string): string {
  const plain = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9 .'&()-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return plain.length >= 3 ? plain : 'Restro restaurant';
}
