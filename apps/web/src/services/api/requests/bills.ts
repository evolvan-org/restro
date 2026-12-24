import {
  API_ERROR_CODES,
  type Bill,
  type BillCancellationReasonsResponse,
  billCancellationReasonsResponseSchema,
  type BillInvoice,
  billInvoiceSchema,
  type BillListQuery,
  type BillListResponse,
  billListResponseSchema,
  type BillPayments,
  billPaymentsResponseSchema,
  type BillPrint,
  billPrintSchema,
  type BillRazorpayState,
  billRazorpayStateSchema,
  billSchema,
  type BillTableTotalsResponse,
  billTableTotalsResponseSchema,
  type BillTimeline,
  type BillTimelineQuery,
  billTimelineSchema,
  type BillTotalsQuery,
  type CancelBillRequest,
  cancelBillRequestSchema,
  type CompBillLineRequest,
  compBillLineRequestSchema,
  type CreateRazorpayLinkRequest,
  createRazorpayLinkRequestSchema,
  errorResponseSchema,
  generateBillRequestSchema,
  type RazorpayLink,
  razorpayLinkSchema,
  type RecordBillPrintRequest,
  recordBillPrintRequestSchema,
  type RecordFailedPaymentRequest,
  recordFailedPaymentRequestSchema,
  type RecordFailedPaymentResponse,
  recordFailedPaymentResponseSchema,
  type RecordPaymentRequest,
  recordPaymentRequestSchema,
  type RecordPaymentResponse,
  recordPaymentResponseSchema,
  type SendBillReceiptRequest,
  sendBillReceiptRequestSchema,
  type SendBillReceiptResponse,
  sendBillReceiptResponseSchema,
  type SplitBillRequest,
  splitBillRequestSchema,
  type SplitBillResponse,
  splitBillResponseSchema,
  type UpdateBillRequest,
  updateBillRequestSchema,
  type UpdateServiceChargeRequest,
  updateServiceChargeRequestSchema,
} from '@rms/api-contract';
import {
  keepPreviousData,
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import axios from 'axios';
import { toast } from 'sonner';

import useShowApiError from '@/hooks/api/useShowApiError';
import { api } from '@/lib/api';
import { getApiErrorBody, getApiErrorCode } from '@/lib/api-error';

import { OrderQueryKey } from '../types/OrderQueryKey';
import { ReservationQueryKey } from '../types/ReservationQueryKey';
import { TableQueryKey } from '../types/TableQueryKey';
import { TODAY_SUMMARY_QUERY_KEY } from './dashboard';

export const BILL_QUERY_KEY = 'bills';
export const BILL_CANCELLATION_REASONS_QUERY_KEY = 'bill-cancellation-reasons';

export function useBillCancellationReasons(
  enabled: boolean,
): UseQueryResult<BillCancellationReasonsResponse> {
  return useQuery({
    queryKey: [BILL_CANCELLATION_REASONS_QUERY_KEY],
    queryFn: async ({ signal }) => {
      const response = await api.get('/bills/cancellation-reasons', {
        signal,
        errorDisplay: 'inline',
      });
      return billCancellationReasonsResponseSchema.parse(response.data);
    },
    enabled,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function useBills(query: BillListQuery, enabled: boolean): UseQueryResult<BillListResponse> {
  return useQuery({
    queryKey: [BILL_QUERY_KEY, 'list', query],
    queryFn: async ({ signal }) => {
      const response = await api.get('/bills', { params: query, signal, errorDisplay: 'inline' });
      return billListResponseSchema.parse(response.data);
    },
    enabled,
    retry: false,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

/** PAID / pending totals per table and section for a range (preset, dates, or all time). */
export function useBillTableTotals(
  query: BillTotalsQuery,
  enabled: boolean,
): UseQueryResult<BillTableTotalsResponse> {
  return useQuery({
    queryKey: [BILL_QUERY_KEY, 'table-totals', query],
    queryFn: async ({ signal }) => {
      const response = await api.get('/bills/table-totals', {
        params: query,
        signal,
        errorDisplay: 'inline',
      });
      return billTableTotalsResponseSchema.parse(response.data);
    },
    enabled,
    retry: false,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

export function useBillTimeline(
  query: BillTimelineQuery | undefined,
): UseQueryResult<BillTimeline> {
  return useQuery({
    queryKey: [BILL_QUERY_KEY, 'timeline', query],
    queryFn: async ({ signal }) => {
      const response = await api.get('/bills/timeline', {
        params: query,
        signal,
        errorDisplay: 'inline',
      });
      return billTimelineSchema.parse(response.data);
    },
    enabled: query !== undefined,
    retry: false,
  });
}

export function useBillPayments(id: string, enabled: boolean): UseQueryResult<BillPayments> {
  return useQuery({
    queryKey: [BILL_QUERY_KEY, 'payments', id],
    queryFn: async ({ signal }) => {
      const response = await api.get(`/bills/${id}/payments`, { signal, errorDisplay: 'inline' });
      return billPaymentsResponseSchema.parse(response.data);
    },
    enabled,
    retry: false,
    staleTime: 0,
  });
}

export function useBill(id: string, enabled: boolean): UseQueryResult<Bill> {
  return useQuery({
    queryKey: [BILL_QUERY_KEY, 'detail', id],
    queryFn: async ({ signal }) => {
      const response = await api.get(`/bills/${id}`, { signal, errorDisplay: 'inline' });
      return billSchema.parse(response.data);
    },
    enabled,
    retry: false,
    staleTime: 0,
  });
}

export function useOrderBill(
  orderId: string | undefined,
  enabled: boolean,
): UseQueryResult<Bill | null> {
  return useQuery({
    queryKey: [BILL_QUERY_KEY, 'order', orderId],
    queryFn: async ({ signal }) => {
      try {
        const response = await api.get(`/orders/${orderId}/bill`, {
          signal,
          errorDisplay: 'inline',
        });
        return billSchema.parse(response.data);
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 404) return null;
        throw error;
      }
    },
    enabled: enabled && Boolean(orderId),
    retry: false,
    staleTime: 0,
  });
}

export function useBillInvoice(id: string, enabled: boolean): UseQueryResult<BillInvoice> {
  return useQuery({
    queryKey: [BILL_QUERY_KEY, 'invoice', id],
    queryFn: async ({ signal }) => {
      const response = await api.get(`/bills/${id}/invoice`, { signal, errorDisplay: 'inline' });
      return billInvoiceSchema.parse(response.data);
    },
    enabled,
    retry: false,
    staleTime: 0,
  });
}

function useBillMutation<T>(
  request: (input: T) => Promise<Bill>,
): UseMutationResult<Bill, Error, T> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to save the bill.');
  return useMutation<Bill, Error, T>({
    mutationFn: request,
    // The manager approval dialog shows approval errors itself (REST-133).
    onError: (error) => {
      if (isApprovalError(error)) return;
      showApiError(error);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [BILL_QUERY_KEY] }),
        queryClient.invalidateQueries({ queryKey: [TableQueryKey.Tables] }),
        queryClient.invalidateQueries({ queryKey: [ReservationQueryKey.Reservations] }),
      ]);
    },
  });
}

export function useGenerateBill(): UseMutationResult<Bill, Error, string> {
  return useBillMutation(async (orderId) => {
    const response = await api.post(`/orders/${orderId}/bill`, generateBillRequestSchema.parse({}));
    return billSchema.parse(response.data);
  });
}

export function useUpdateBill(): UseMutationResult<
  Bill,
  Error,
  { id: string; input: UpdateBillRequest }
> {
  return useBillMutation(async ({ id, input }) => {
    const response = await api.patch(`/bills/${id}`, updateBillRequestSchema.parse(input));
    return billSchema.parse(response.data);
  });
}

/** True for APPROVAL_REQUIRED / APPROVAL_INVALID: a manager's email and PIN are needed. */
export function isApprovalError(error: unknown): boolean {
  const code = getApiErrorBody(error, errorResponseSchema)?.code;
  return code === API_ERROR_CODES.APPROVAL_REQUIRED || code === API_ERROR_CODES.APPROVAL_INVALID;
}

/**
 * Records a print before the browser prints it (REST-134). A paid reprint answers
 * APPROVAL_REQUIRED unless the user holds bill:reprint; the approval dialog handles that.
 */
export function useRecordBillPrint(): UseMutationResult<
  BillPrint,
  Error,
  { id: string; input: RecordBillPrintRequest }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to print the bill.');
  return useMutation({
    mutationFn: async ({ id, input }) => {
      const response = await api.post(
        `/bills/${id}/prints`,
        recordBillPrintRequestSchema.parse(input),
      );
      return billPrintSchema.parse(response.data);
    },
    onError: (error) => {
      if (isApprovalError(error)) return;
      showApiError(error);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [BILL_QUERY_KEY] });
    },
  });
}

/** Emails or re-WhatsApps a paid bill's receipt (REST-134). */
export function useSendBillReceipt(): UseMutationResult<
  SendBillReceiptResponse,
  Error,
  { id: string; input: SendBillReceiptRequest }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to send the receipt.');
  return useMutation({
    mutationFn: async ({ id, input }) => {
      const response = await api.post(
        `/bills/${id}/receipts`,
        sendBillReceiptRequestSchema.parse(input),
      );
      return sendBillReceiptResponseSchema.parse(response.data);
    },
    onError: (error: Error) => showApiError(error),
    onSuccess: async (result) => {
      if (result.status === 'SENT') toast.success('Receipt sent');
      else toast.error('WhatsApp did not accept the receipt. Try again.');
      await queryClient.invalidateQueries({ queryKey: [BILL_QUERY_KEY] });
    },
  });
}

/** Removes (guest declined, reason required) or restores the optional service charge. */
export function useUpdateServiceCharge(): UseMutationResult<
  Bill,
  Error,
  { id: string; input: UpdateServiceChargeRequest }
> {
  return useBillMutation(async ({ id, input }) => {
    const response = await api.patch(
      `/bills/${id}/service-charge`,
      updateServiceChargeRequestSchema.parse(input),
    );
    return billSchema.parse(response.data);
  });
}

/** Sets the free units on one bill line; an increase may need a manager's approval. */
export function useCompBillLine(): UseMutationResult<
  Bill,
  Error,
  { id: string; orderItemId: string; input: CompBillLineRequest }
> {
  return useBillMutation(async ({ id, orderItemId, input }) => {
    const response = await api.put(
      `/bills/${id}/lines/${orderItemId}/comp`,
      compBillLineRequestSchema.parse(input),
    );
    return billSchema.parse(response.data);
  });
}

export function useCancelBill(): UseMutationResult<
  Bill,
  Error,
  { id: string; input: CancelBillRequest }
> {
  return useBillMutation(async ({ id, input }) => {
    const response = await api.patch(`/bills/${id}/cancel`, cancelBillRequestSchema.parse(input));
    return billSchema.parse(response.data);
  });
}

export function useRecordPayment(): UseMutationResult<
  RecordPaymentResponse,
  Error,
  { id: string; input: RecordPaymentRequest }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to record the payment.');
  return useMutation<RecordPaymentResponse, Error, { id: string; input: RecordPaymentRequest }>({
    mutationFn: async ({ id, input }) => {
      const response = await api.post(
        `/bills/${id}/payments`,
        recordPaymentRequestSchema.parse(input),
      );
      return recordPaymentResponseSchema.parse(response.data);
    },
    onError: (error) => {
      // The payment form asks staff whose bill this is; no toast for that.
      if (getApiErrorCode(error) === API_ERROR_CODES.BILL_PARTY_UNCONFIRMED) return;
      showApiError(error);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [BILL_QUERY_KEY] }),
        queryClient.invalidateQueries({ queryKey: [TableQueryKey.Tables] }),
        queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] }),
        queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Reservations] }),
        queryClient.invalidateQueries({ queryKey: [ReservationQueryKey.Reservations] }),
        queryClient.invalidateQueries({ queryKey: [TODAY_SUMMARY_QUERY_KEY] }),
      ]);
    },
  });
}

/** Splitting or unsplitting changes the root, its guest bills and the table they sit on. */
function invalidateBillState(queryClient: ReturnType<typeof useQueryClient>): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [BILL_QUERY_KEY] }),
    queryClient.invalidateQueries({ queryKey: [TableQueryKey.Tables] }),
    queryClient.invalidateQueries({ queryKey: [ReservationQueryKey.Reservations] }),
  ]);
}

export function useSplitBill(): UseMutationResult<
  SplitBillResponse,
  Error,
  { id: string; input: SplitBillRequest }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to split the bill.');
  return useMutation<SplitBillResponse, Error, { id: string; input: SplitBillRequest }>({
    mutationFn: async ({ id, input }) => {
      const response = await api.post(`/bills/${id}/split`, splitBillRequestSchema.parse(input));
      return splitBillResponseSchema.parse(response.data);
    },
    onError: showApiError,
    onSuccess: () => invalidateBillState(queryClient),
  });
}

export function useUnsplitBill(): UseMutationResult<Bill, Error, string> {
  return useBillMutation(async (id) => {
    const response = await api.post(`/bills/${id}/unsplit`);
    return billSchema.parse(response.data);
  });
}

export function useRecordFailedPayment(): UseMutationResult<
  RecordFailedPaymentResponse,
  Error,
  { id: string; input: RecordFailedPaymentRequest }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to log the failed attempt.');
  return useMutation<
    RecordFailedPaymentResponse,
    Error,
    { id: string; input: RecordFailedPaymentRequest }
  >({
    mutationFn: async ({ id, input }) => {
      const response = await api.post(
        `/bills/${id}/payments/failed`,
        recordFailedPaymentRequestSchema.parse(input),
      );
      return recordFailedPaymentResponseSchema.parse(response.data);
    },
    onError: showApiError,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [BILL_QUERY_KEY] }),
  });
}

// ----- Razorpay payment link / dynamic QR (REST-121) -----

/**
 * Online collection state for a bill. While a link waits for payment this polls, asking the API to
 * check with Razorpay too, so the bill settles here even if a webhook is slow.
 */
export function useBillRazorpay(id: string, enabled: boolean): UseQueryResult<BillRazorpayState> {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: [BILL_QUERY_KEY, 'razorpay', id],
    queryFn: async ({ signal }) => {
      const previous = queryClient.getQueryData<BillRazorpayState>([
        BILL_QUERY_KEY,
        'razorpay',
        id,
      ]);
      const response = await api.get(`/bills/${id}/razorpay`, {
        signal,
        params: previous?.link?.status === 'CREATED' ? { refresh: 'true' } : undefined,
        errorDisplay: 'inline',
      });
      const state = billRazorpayStateSchema.parse(response.data);
      if (previous?.link?.status === 'CREATED' && state.link?.status === 'CAPTURED') {
        await invalidateAfterPayment(queryClient);
      }
      return state;
    },
    enabled,
    retry: false,
    refetchInterval: (query) => (query.state.data?.link?.status === 'CREATED' ? 5_000 : false),
  });
}

async function invalidateAfterPayment(
  queryClient: ReturnType<typeof useQueryClient>,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: [BILL_QUERY_KEY], refetchType: 'active' }),
    queryClient.invalidateQueries({ queryKey: [TableQueryKey.Tables] }),
    queryClient.invalidateQueries({ queryKey: [OrderQueryKey.Current] }),
    queryClient.invalidateQueries({ queryKey: [ReservationQueryKey.Reservations] }),
    queryClient.invalidateQueries({ queryKey: [TODAY_SUMMARY_QUERY_KEY] }),
  ]);
}

export function useCreateRazorpayLink(): UseMutationResult<
  RazorpayLink,
  Error,
  { id: string; input: CreateRazorpayLinkRequest }
> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to create the payment link.');
  return useMutation<RazorpayLink, Error, { id: string; input: CreateRazorpayLinkRequest }>({
    mutationFn: async ({ id, input }) => {
      const response = await api.post(
        `/bills/${id}/razorpay/link`,
        createRazorpayLinkRequestSchema.parse(input),
      );
      return razorpayLinkSchema.parse(response.data);
    },
    onError: showApiError,
    onSuccess: (link, { id }) => {
      queryClient.setQueryData<BillRazorpayState>([BILL_QUERY_KEY, 'razorpay', id], (state) =>
        state ? { ...state, link } : state,
      );
    },
  });
}

export function useSimulateRazorpayLink(): UseMutationResult<RazorpayLink, Error, string> {
  const queryClient = useQueryClient();
  const showApiError = useShowApiError('Unable to simulate the payment.');
  return useMutation<RazorpayLink, Error, string>({
    mutationFn: async (id) =>
      razorpayLinkSchema.parse((await api.post(`/bills/${id}/razorpay/link/simulate`)).data),
    onError: showApiError,
    onSuccess: async () => invalidateAfterPayment(queryClient),
  });
}
