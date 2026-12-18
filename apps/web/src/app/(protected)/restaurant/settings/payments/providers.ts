import { razorpayStatus, useRazorpaySettings } from './razorpay/razorpay-settings';

/** What the provider list shows about one provider. */
export type ProviderStatus = {
  /** Short badge text, e.g. "Enabled", "Paused", "Not configured". */
  label: string;
  /** True when the provider is taking payments right now. */
  active: boolean;
  /** True once anything is set up, so the card says "Manage" rather than "Set up". */
  configured: boolean;
  /** Extra facts shown under the name, e.g. ["Your Razorpay account", "Test mode"]. */
  details: string[];
};

export type ProviderStatusQuery = {
  status: ProviderStatus | undefined;
  isPending: boolean;
  isError: boolean;
  refetch: () => void;
};

export type PaymentProvider = {
  /** Also the URL segment: /restaurant/settings/payments/<id>. */
  id: string;
  name: string;
  description: string;
  /** Logo in /public, drawn on `logoBackground`. */
  logo: { src: string; width: number; height: number };
  logoBackground: string;
  /** A React hook, called once per provider card. */
  useStatus: () => ProviderStatusQuery;
};

/**
 * Online payment providers a restaurant can connect, in display order. To add one, give it a
 * folder beside `razorpay/` with its own page and a status hook, then list it here.
 */
export const PAYMENT_PROVIDERS: readonly PaymentProvider[] = [
  {
    id: 'razorpay',
    name: 'Razorpay',
    description:
      'UPI, cards, net banking and wallets on bills, payment links and QR orders. Use your own Razorpay account or get paid through Restro.',
    logo: { src: '/razorpay-logo.svg', width: 116, height: 24 },
    logoBackground: '#101b2f',
    useStatus: () => {
      const query = useRazorpaySettings();
      return {
        status: query.data && razorpayStatus(query.data),
        isPending: query.isPending,
        isError: query.isError,
        refetch: () => void query.refetch(),
      };
    },
  },
];

export const PAYMENTS_PATH = '/restaurant/settings/payments';
