import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AdminRefund, AdminRefundListResponse } from '@rms/api-contract';

import { AdminAuditRepository } from '../audit/admin-audit.repository';
import type { AdminActor } from '../auth/admin-request';
import { AdminRefundsRepository, type RefundRecord } from './admin-refunds.repository';

/** Plan payments that bought nothing. The money itself is sent from the Razorpay dashboard. */
@Injectable()
export class AdminRefundsService {
  constructor(
    private readonly repository: AdminRefundsRepository,
    private readonly audit: AdminAuditRepository,
  ) {}

  async list(): Promise<AdminRefundListResponse> {
    return { data: (await this.repository.findDue()).map(toAdminRefund) };
  }

  /** Records that the money was sent back; returns what is still due. */
  async markRefunded(admin: AdminActor, id: string): Promise<AdminRefundListResponse> {
    await this.repository.transaction(async (tx) => {
      const payment = await this.repository.find(tx, id);
      if (!payment) throw new NotFoundException('Payment not found');
      if (!(await this.repository.markRefunded(tx, id, new Date()))) {
        throw new ConflictException(
          payment.refundDueAt
            ? 'This payment is already marked as refunded'
            : "This payment isn't due a refund",
        );
      }
      await this.audit.append(tx, {
        adminId: admin.id,
        restaurantId: payment.restaurantId,
        action: 'PAYMENT_REFUNDED',
        after: {
          paymentId: id,
          gatewayPaymentId: payment.gatewayPaymentId,
          packageName: payment.package.name,
          totalPaise: payment.totalPaise,
        },
      });
    });
    return this.list();
  }
}

function toAdminRefund(payment: RefundRecord): AdminRefund {
  return {
    id: payment.id,
    restaurantId: payment.restaurantId,
    restaurantName: payment.restaurant.name,
    packageName: payment.package.name,
    totalPaise: payment.totalPaise,
    gatewayPaymentId: payment.gatewayPaymentId,
    paidAt: (payment.capturedAt ?? payment.createdAt).toISOString(),
    refundDueAt: (payment.refundDueAt ?? payment.createdAt).toISOString(),
  };
}
