'use client';

/** Minimal typing for Razorpay Standard Checkout (https://checkout.razorpay.com/v1/checkout.js). */
type OrderSuccess = {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
};
type SubscriptionSuccess = { razorpay_payment_id: string; razorpay_subscription_id: string };

type OrderSubject = { order_id: string; amount: number; currency: string };
type SubscriptionSubject = { subscription_id: string };
type Subject = OrderSubject | SubscriptionSubject;
type SuccessOf<S extends Subject> = S extends OrderSubject ? OrderSuccess : SubscriptionSuccess;

export type CheckoutPrefill = { name?: string; email?: string; contact?: string };

type CheckoutDetails = {
  key: string;
  name: string;
  description: string;
  prefill?: CheckoutPrefill;
  theme?: { color?: string };
};

type RazorpayOptions<S extends Subject> = S &
  CheckoutDetails & {
    handler: (response: SuccessOf<S>) => void;
    modal?: { ondismiss?: () => void; confirm_close?: boolean };
  };

type RazorpayInstance = {
  open: () => void;
  on: (
    event: 'payment.failed',
    listener: (response: { error?: { description?: string } }) => void,
  ) => void;
};

declare global {
  interface Window {
    Razorpay?: new <S extends Subject>(options: RazorpayOptions<S>) => RazorpayInstance;
  }
}

const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';
let loading: Promise<void> | null = null;

export function loadRazorpayCheckout(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = null;
      reject(new Error('Razorpay checkout could not load'));
    };
    document.body.appendChild(script);
  });
  return loading;
}

export type CheckoutOutcome<S extends Subject = OrderSubject> =
  | { kind: 'success'; payment: SuccessOf<S> }
  | { kind: 'failed'; reason: string | null }
  | { kind: 'cancelled' };

/**
 * Opens Razorpay Checkout for an order or an auto-debit approval. Resolves once: success, failed
 * (closed after a failed attempt) or cancelled (closed before paying). Checkout lets the payer retry
 * inside the modal.
 */
export async function openRazorpayCheckout<S extends Subject>(
  options: S & CheckoutDetails,
): Promise<CheckoutOutcome<S>> {
  await loadRazorpayCheckout();
  const Razorpay = window.Razorpay;
  if (!Razorpay) throw new Error('Razorpay checkout could not load');
  return new Promise<CheckoutOutcome<S>>((resolve) => {
    let failure: string | null | undefined;
    // Object.assign, unlike a spread, keeps the generic subject's type.
    const instance = new Razorpay<S>(
      Object.assign({}, options, {
        handler: (payment: SuccessOf<S>) => resolve({ kind: 'success' as const, payment }),
        modal: {
          confirm_close: true,
          ondismiss: () =>
            resolve(
              failure === undefined ? { kind: 'cancelled' } : { kind: 'failed', reason: failure },
            ),
        },
      }),
    );
    instance.on('payment.failed', (response) => {
      failure = response.error?.description ?? null;
    });
    instance.open();
  });
}
