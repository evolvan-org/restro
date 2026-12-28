import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';

import { errorDiagnostics } from '../common/logging/error-diagnostics';
import { MandatesRepository } from './mandates.repository';
import { MandatesService } from './mandates.service';
import { PLATFORM_PAYMENT_GATEWAY, type PlatformPaymentGateway } from './platform-payment.gateway';
import { SubscriptionCustomersService } from './subscription-customers.service';
import { SubscriptionsRepository } from './subscriptions.repository';
import { SubscriptionsService } from './subscriptions.service';

const RUN_INTERVAL_MS = 5 * 60_000;
/** Leaves the checkout and webhook time to settle an order first. */
const ORDER_MIN_AGE_MS = 10 * 60_000;
const GIVE_UP_AFTER_MS = 24 * 60 * 60_000;

/** Every five minutes: finds plan payments whose confirmation and webhook were both lost. */
@Injectable()
export class SubscriptionPaymentReconcilerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(SubscriptionPaymentReconcilerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(PLATFORM_PAYMENT_GATEWAY) private readonly gateway: PlatformPaymentGateway | null,
    private readonly payments: SubscriptionsRepository,
    private readonly subscriptions: SubscriptionsService,
    private readonly mandatesRepository: MandatesRepository,
    private readonly mandates: MandatesService,
    private readonly customers: SubscriptionCustomersService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.gateway) return;
    this.timer = setInterval(() => void this.run(), RUN_INTERVAL_MS);
    this.timer.unref();
    void this.run();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async run(now = new Date()): Promise<void> {
    if (!this.gateway || this.running) return;
    this.running = true;
    try {
      await this.reconcileOrders(this.gateway, now);
      await this.reconcileMandates(this.gateway, now);
      await this.customers.createMissing(now);
    } catch (error) {
      this.logger.error('Plan payment reconciliation failed', errorDiagnostics(error));
    } finally {
      this.running = false;
    }
  }

  private async reconcileOrders(gateway: PlatformPaymentGateway, now: Date): Promise<void> {
    const giveUpBefore = new Date(now.getTime() - GIVE_UP_AFTER_MS);
    const open = await this.payments.findUnconfirmedOrders(
      gateway.provider,
      new Date(now.getTime() - ORDER_MIN_AGE_MS),
    );
    for (const { id, gatewayOrderId, createdAt } of open) {
      if (!gatewayOrderId) continue;
      await this.attempt({ paymentId: id }, async () => {
        const result = await gateway.fetchOrderPayment(gatewayOrderId);
        if (result.status === 'paid') {
          await this.subscriptions.capturePayment(id, result.paymentId);
          return;
        }
        if (result.status === 'failed') await this.payments.recordFirstFailure(id, result.reason);
        if (createdAt < giveUpBefore) await this.payments.markFailed(id);
      });
    }
  }

  private async reconcileMandates(gateway: PlatformPaymentGateway, now: Date): Promise<void> {
    const createdAfter = new Date(now.getTime() - GIVE_UP_AFTER_MS);
    const due = await this.mandatesRepository.findToSync(gateway.provider, now, createdAfter);
    for (const mandateId of due) {
      await this.attempt({ mandateId }, () => this.mandates.sync(mandateId));
    }
    await this.mandates.closeAtGateway();
  }

  /** One failure must not hold back the others; the next run tries again. */
  private async attempt(subject: object, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error('Unable to reconcile a plan payment', {
        ...subject,
        ...errorDiagnostics(error),
      });
    }
  }
}
