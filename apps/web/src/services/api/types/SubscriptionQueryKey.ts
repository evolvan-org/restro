/** Query keys for the subscription domain: every `useQuery` in `requests/subscription.ts`. */
export enum SubscriptionQueryKey {
  Subscription = 'subscription',
  Invoices = 'subscription-invoices',
  Payments = 'subscription-payments',
  Quote = 'subscription-quote',
}
