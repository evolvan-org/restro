'use client';

/** Minimal typing for Razorpay Standard Checkout (https://checkout.razorpay.com/v1/checkout.js). */
type RazorpaySuccess = {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
};

type RazorpayOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: { name?: string; contact?: string };
  theme?: { color?: string };
  handler: (response: RazorpaySuccess) => void;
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
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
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

export type CheckoutOutcome =
  | { kind: 'success'; payment: RazorpaySuccess }
  | { kind: 'failed'; reason: string | null }
  | { kind: 'cancelled' };

/**
 * Opens Razorpay Checkout and resolves once: success, failed (the guest gave up after a failed
 * attempt) or cancelled (closed before paying). Checkout lets the guest retry inside the modal.
 */
export async function openRazorpayCheckout(
  options: Omit<RazorpayOptions, 'handler' | 'modal'>,
): Promise<CheckoutOutcome> {
  await loadRazorpayCheckout();
  const Razorpay = window.Razorpay;
  if (!Razorpay) throw new Error('Razorpay checkout could not load');
  return new Promise<CheckoutOutcome>((resolve) => {
    let failure: string | null | undefined;
    const instance = new Razorpay({
      ...options,
      handler: (payment) => resolve({ kind: 'success', payment }),
      modal: {
        confirm_close: true,
        ondismiss: () =>
          resolve(
            failure === undefined ? { kind: 'cancelled' } : { kind: 'failed', reason: failure },
          ),
      },
    });
    instance.on('payment.failed', (response) => {
      failure = response.error?.description ?? null;
    });
    instance.open();
  });
}
