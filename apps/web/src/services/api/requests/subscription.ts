import {
  type ChooseTrialPlanRequest,
  type ConfirmCheckoutRequest,
  type ConfirmMandateRequest,
  type QuoteRequest,
  type QuoteResponse,
  quoteResponseSchema,
  type ScheduleDowngradeRequest,
  type SimulateCheckoutRequest,
  simulateCheckoutResponseSchema,
  type StartCheckoutRequest,
  type StartCheckoutResponse,
  startCheckoutResponseSchema,
  type StartMandateRequest,
  type StartMandateResponse,
  startMandateResponseSchema,
  type SubscriptionInvoice,
  type SubscriptionInvoiceListResponse,
  subscriptionInvoiceListResponseSchema,
  type SubscriptionPaymentListResponse,
  subscriptionPaymentListResponseSchema,
  type SubscriptionResponse,
  subscriptionResponseSchema,
} from '@rms/api-contract';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import axios from 'axios';

import useShowApiError from '@/hooks/api/useShowApiError';
import { api } from '@/lib/api';
import { downloadBlob } from '@/lib/download-blob';
import { useAccessToken } from '@/store/hooks/auth';

import { ProfileQueryKey } from '../types/ProfileQueryKey';
import { SubscriptionQueryKey } from '../types/SubscriptionQueryKey';

const ENDPOINT = '/subscription';

/** Null until the owner picks a plan in setup. */
export function useSubscription(): UseQueryResult<SubscriptionResponse | null> {
  const accessToken = useAccessToken();

  return useQuery({
    queryKey: [SubscriptionQueryKey.Subscription],
    queryFn: async (): Promise<SubscriptionResponse | null> => {
      try {
        const response = await api.get(ENDPOINT, { errorDisplay: 'inline' });
        return subscriptionResponseSchema.parse(response.data);
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 404) return null;
        throw error;
      }
    },
    enabled: Boolean(accessToken),
  });
}

export function useSubscriptionPayments(
  enabled: boolean,
): UseQueryResult<SubscriptionPaymentListResponse> {
  return useQuery({
    queryKey: [SubscriptionQueryKey.Payments],
    queryFn: async (): Promise<SubscriptionPaymentListResponse> => {
      const response = await api.get(`${ENDPOINT}/payments`, { errorDisplay: 'inline' });
      return subscriptionPaymentListResponseSchema.parse(response.data);
    },
    enabled,
  });
}

export function useSubscriptionInvoices(): UseQueryResult<SubscriptionInvoiceListResponse> {
  return useQuery({
    queryKey: [SubscriptionQueryKey.Invoices],
    queryFn: async (): Promise<SubscriptionInvoiceListResponse> => {
      const response = await api.get(`${ENDPOINT}/invoices`, { errorDisplay: 'inline' });
      return subscriptionInvoiceListResponseSchema.parse(response.data);
    },
  });
}

/** The dialog shows the failure itself. */
export function usePayInvoice(): UseMutationResult<StartCheckoutResponse, Error, string> {
  return useMutation({
    mutationFn: async (id: string): Promise<StartCheckoutResponse> => {
      const response = await api.post(`${ENDPOINT}/invoices/${id}/pay`, undefined, {
        errorDisplay: 'inline',
      });
      return startCheckoutResponseSchema.parse(response.data);
    },
  });
}

export function useDownloadInvoice(): UseMutationResult<
  void,
  Error,
  Pick<SubscriptionInvoice, 'id' | 'number'>
> {
  return useMutation<void, Error, Pick<SubscriptionInvoice, 'id' | 'number'>>({
    mutationFn: async ({ id, number }): Promise<void> => {
      const response = await api.get<Blob>(`${ENDPOINT}/invoices/${id}/pdf`, {
        responseType: 'blob',
      });
      downloadBlob(response.data, `${number.replaceAll('/', '-')}.pdf`);
    },
    onError: useShowApiError("The invoice didn't download."),
  });
}

/** Priced fresh each time it's shown: a prorated amount changes from day to day. */
export function useQuote(request: QuoteRequest): UseQueryResult<QuoteResponse> {
  return useQuery({
    queryKey: [SubscriptionQueryKey.Quote, request.packageId, request.interval],
    queryFn: async (): Promise<QuoteResponse> => {
      const response = await api.post(`${ENDPOINT}/quote`, request, { errorDisplay: 'inline' });
      return quoteResponseSchema.parse(response.data);
    },
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
}

/** The checkout panel shows the failure itself. */
export function useStartCheckout(): UseMutationResult<
  StartCheckoutResponse,
  Error,
  StartCheckoutRequest
> {
  return useMutation({
    mutationFn: async (input: StartCheckoutRequest): Promise<StartCheckoutResponse> => {
      const response = await api.post(`${ENDPOINT}/checkout`, input, { errorDisplay: 'inline' });
      return startCheckoutResponseSchema.parse(response.data);
    },
  });
}

/** Stores the new plan and refreshes the profile, which decides the modules and the lock. */
function useApplySubscription(): (subscription: SubscriptionResponse) => Promise<void> {
  const queryClient = useQueryClient();
  return async (subscription) => {
    queryClient.setQueryData([SubscriptionQueryKey.Subscription], subscription);
    // Every quote was priced for the old plan; the next checkout step must not reuse one.
    queryClient.removeQueries({ queryKey: [SubscriptionQueryKey.Quote] });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [ProfileQueryKey.Profile] }),
      queryClient.invalidateQueries({ queryKey: [SubscriptionQueryKey.Payments] }),
      queryClient.invalidateQueries({ queryKey: [SubscriptionQueryKey.Invoices] }),
    ]);
  };
}

const CONFIRM_RETRY_MS = 3_000;
const CONFIRM_ATTEMPTS = 10;

/**
 * The money may already be gone when a confirmation fails, so it is repeated for up to 30 seconds.
 * Not after a 4xx: that is an answer, e.g. the plan changed since the checkout was opened.
 */
async function untilConfirmed(
  confirm: () => Promise<SubscriptionResponse>,
): Promise<SubscriptionResponse> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await confirm();
    } catch (error) {
      const status = axios.isAxiosError(error) ? (error.response?.status ?? 503) : 0;
      if (status < 500 || attempt === CONFIRM_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, CONFIRM_RETRY_MS));
    }
  }
}

async function confirmCheckout(input: ConfirmCheckoutRequest): Promise<SubscriptionResponse> {
  const response = await api.post(`${ENDPOINT}/checkout/confirm`, input, {
    errorDisplay: 'inline',
  });
  return subscriptionResponseSchema.parse(response.data);
}

export function useConfirmCheckout(): UseMutationResult<
  SubscriptionResponse,
  Error,
  ConfirmCheckoutRequest
> {
  return useMutation({
    mutationFn: (input: ConfirmCheckoutRequest) => untilConfirmed(() => confirmCheckout(input)),
    onSuccess: useApplySubscription(),
  });
}

/** Auto-debit for a monthly plan. The checkout panel shows a failure itself. */
export function useStartMandate(): UseMutationResult<
  StartMandateResponse,
  Error,
  StartMandateRequest
> {
  return useMutation({
    mutationFn: async (input: StartMandateRequest): Promise<StartMandateResponse> => {
      const response = await api.post(`${ENDPOINT}/mandate`, input, { errorDisplay: 'inline' });
      return startMandateResponseSchema.parse(response.data);
    },
  });
}

export function useConfirmMandate(): UseMutationResult<
  SubscriptionResponse,
  Error,
  ConfirmMandateRequest
> {
  return useMutation({
    mutationFn: (input: ConfirmMandateRequest) =>
      untilConfirmed(async () => {
        const response = await api.post(`${ENDPOINT}/mandate/confirm`, input, {
          errorDisplay: 'inline',
        });
        return subscriptionResponseSchema.parse(response.data);
      }),
    onSuccess: useApplySubscription(),
  });
}

/** Test provider only: approves auto-debit without Razorpay. */
export function useTestMandate(): UseMutationResult<
  SubscriptionResponse,
  Error,
  ConfirmMandateRequest
> {
  return useMutation({
    mutationFn: async (input: ConfirmMandateRequest): Promise<SubscriptionResponse> => {
      const response = await api.post(`${ENDPOINT}/mandate/simulate`, input, {
        errorDisplay: 'inline',
      });
      return subscriptionResponseSchema.parse(response.data);
    },
    onSuccess: useApplySubscription(),
  });
}

export function useCancelMandate(): UseMutationResult<SubscriptionResponse, Error, void> {
  return useMutation<SubscriptionResponse, Error, void>({
    mutationFn: async (): Promise<SubscriptionResponse> => {
      const response = await api.delete(`${ENDPOINT}/mandate`);
      return subscriptionResponseSchema.parse(response.data);
    },
    onSuccess: useApplySubscription(),
    onError: useShowApiError('Unable to turn off auto-debit.'),
  });
}

/** Test provider only: pays the order, then confirms it the way a real checkout would. */
export function useTestPayment(): UseMutationResult<
  SubscriptionResponse,
  Error,
  SimulateCheckoutRequest
> {
  return useMutation({
    mutationFn: async (input: SimulateCheckoutRequest): Promise<SubscriptionResponse> => {
      const response = await api.post(`${ENDPOINT}/checkout/simulate`, input, {
        errorDisplay: 'inline',
      });
      return confirmCheckout(simulateCheckoutResponseSchema.parse(response.data));
    },
    onSuccess: useApplySubscription(),
  });
}

/** Starts the free trial of a plan in setup, or moves a running trial to another plan. */
export function useChooseTrialPlan(): UseMutationResult<
  SubscriptionResponse,
  Error,
  ChooseTrialPlanRequest
> {
  return useMutation<SubscriptionResponse, Error, ChooseTrialPlanRequest>({
    mutationFn: async (input: ChooseTrialPlanRequest): Promise<SubscriptionResponse> => {
      const response = await api.post(`${ENDPOINT}/trial-plan`, input);
      return subscriptionResponseSchema.parse(response.data);
    },
    onSuccess: useApplySubscription(),
    onError: useShowApiError('Unable to choose this plan.'),
  });
}

export function useScheduleDowngrade(): UseMutationResult<
  SubscriptionResponse,
  Error,
  ScheduleDowngradeRequest
> {
  return useMutation<SubscriptionResponse, Error, ScheduleDowngradeRequest>({
    mutationFn: async (input: ScheduleDowngradeRequest): Promise<SubscriptionResponse> => {
      const response = await api.post(`${ENDPOINT}/downgrade`, input);
      return subscriptionResponseSchema.parse(response.data);
    },
    onSuccess: useApplySubscription(),
    onError: useShowApiError('Unable to schedule the change.'),
  });
}

export function useCancelDowngrade(): UseMutationResult<SubscriptionResponse, Error, void> {
  return useMutation<SubscriptionResponse, Error, void>({
    mutationFn: async (): Promise<SubscriptionResponse> => {
      const response = await api.delete(`${ENDPOINT}/downgrade`);
      return subscriptionResponseSchema.parse(response.data);
    },
    onSuccess: useApplySubscription(),
    onError: useShowApiError('Unable to cancel the change.'),
  });
}
