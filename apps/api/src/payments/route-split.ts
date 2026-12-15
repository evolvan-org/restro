import { Prisma } from '@rms/db';

import type { GatewayTransfer } from './razorpay.gateway';
import type { RouteTarget } from './razorpay-settings.service';

export type RouteSplit = {
  accountId: string;
  /** Sent to the restaurant: the payment less Restro's fee. */
  transferAmount: Prisma.Decimal;
  platformFee: Prisma.Decimal;
};

/**
 * Restro's fee is a percentage of the bill part only, rounded down to the paisa so rounding
 * never costs the restaurant. Tips always go to the restaurant in full.
 */
export function routeSplit(
  route: RouteTarget,
  baseAmount: Prisma.Decimal,
  tipAmount: Prisma.Decimal,
): RouteSplit {
  const platformFee = baseAmount
    .mul(route.feePercent)
    .div(100)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
  return {
    accountId: route.accountId,
    transferAmount: baseAmount.plus(tipAmount).minus(platformFee),
    platformFee,
  };
}

export function routeTransfer(
  split: RouteSplit,
  notes: { transactionId: string; restaurantId: string; billId: string },
): GatewayTransfer {
  return {
    account: split.accountId,
    amountPaise: split.transferAmount.mul(100).toNumber(),
    notes: {
      transaction_id: notes.transactionId,
      restaurant_id: notes.restaurantId,
      bill_id: notes.billId,
    },
  };
}
