'use client';

import type { StartCheckoutResponse, SubscriptionResponse } from '@rms/api-contract';
import { useState } from 'react';

import { getApiErrorMessage } from '@/lib/api-error';
import { type CheckoutPrefill, openRazorpayCheckout } from '@/lib/razorpay-checkout';
import { useProfile } from '@/services/api/requests/profile';
import { useConfirmCheckout, useTestPayment } from '@/services/api/requests/subscription';

type TestCheckout = { amountPaise: number; pay: () => Promise<SubscriptionResponse> };
/** The updated plan, or null when nothing was paid (yet). */
type Work = () => Promise<SubscriptionResponse | null>;

type Checkout = {
  busy: string | null;
  error: string | null;
  /** Set once a test order is open: the next click pays it without Razorpay. */
  test: TestCheckout | null;
  setBusy: (label: string) => void;
  setTest: (test: TestCheckout) => void;
  prefill: CheckoutPrefill | undefined;
  run: (label: string, fallback: string, work: Work) => Promise<void>;
  /** Shows why checkout ended without a payment. */
  stopped: (outcome: { kind: 'failed'; reason: string | null } | { kind: 'cancelled' }) => null;
  payOrder: (order: StartCheckoutResponse, description: string) => ReturnType<Work>;
};

/** Pays one Razorpay order and confirms it; shared by plan checkouts and invoices. */
export function useCheckout(onPaid: (subscription: SubscriptionResponse) => void): Checkout {
  const confirmCheckout = useConfirmCheckout();
  const testPayment = useTestPayment();
  const { data: profile } = useProfile();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<TestCheckout | null>(null);
  // The same email and phone as the Razorpay customer made when the plan was picked.
  const prefill = profile && {
    name: profile.name,
    email: profile.email,
    ...(profile.phone && { contact: profile.phone }),
  };

  const run: Checkout['run'] = async (label, fallback, work) => {
    setError(null);
    setBusy(label);
    try {
      const subscription = await work();
      if (subscription) onPaid(subscription);
    } catch (cause) {
      setError(getApiErrorMessage(cause, fallback));
    } finally {
      setBusy(null);
    }
  };

  const stopped: Checkout['stopped'] = (outcome) => {
    if (outcome.kind === 'failed') {
      setError(outcome.reason ?? "The payment didn't go through. Try again.");
    }
    return null;
  };

  const payOrder: Checkout['payOrder'] = async (order, description) => {
    const { paymentId, gatewayOrderId, amountPaise, currency, keyId } = order;
    if (order.provider === 'fake') {
      setTest({ amountPaise, pay: () => testPayment.mutateAsync({ paymentId }) });
      return null;
    }
    const outcome = await openRazorpayCheckout({
      key: keyId,
      order_id: gatewayOrderId,
      amount: amountPaise,
      currency,
      name: 'Restro',
      description,
      prefill,
    });
    if (outcome.kind !== 'success') return stopped(outcome);
    setBusy('Confirming…');
    return confirmCheckout.mutateAsync({
      paymentId,
      gatewayOrderId,
      gatewayPaymentId: outcome.payment.razorpay_payment_id,
      signature: outcome.payment.razorpay_signature,
    });
  };

  return { busy, error, test, setBusy, setTest, prefill, run, stopped, payOrder };
}
