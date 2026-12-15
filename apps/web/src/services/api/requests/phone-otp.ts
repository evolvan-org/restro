import {
  phoneVerificationConfigSchema,
  sendPhoneOtpResponseSchema,
  type VerifyPhoneOtpRequest,
  verifyPhoneOtpResponseSchema,
} from '@rms/api-contract';
import { useQuery } from '@tanstack/react-query';
import type { AxiosInstance, AxiosRequestConfig } from 'axios';

import type { PhoneOtpApi } from '@/hooks/usePhoneOtp';
import { api } from '@/lib/api';
import { getApiErrorMessage } from '@/lib/api-error';

/**
 * Send/verify calls for one phone OTP endpoint pair (REST-116), e.g. `/auth/phone-otp`. Errors are
 * shown inline under the phone field, never as global toasts.
 */
export function phoneOtpApi(
  basePath: string,
  options: {
    client?: AxiosInstance;
    headers?: AxiosRequestConfig['headers'];
    errorMessage?: PhoneOtpApi['errorMessage'];
  } = {},
): PhoneOtpApi {
  const client = options.client ?? api;
  const config: AxiosRequestConfig = { headers: options.headers, errorDisplay: 'inline' };
  return {
    send: async (phone: string) =>
      sendPhoneOtpResponseSchema.parse(
        (await client.post(`${basePath}/send`, { phone }, config)).data,
      ),
    verify: async (input: VerifyPhoneOtpRequest) =>
      verifyPhoneOtpResponseSchema.parse(
        (await client.post(`${basePath}/verify`, input, config)).data,
      ),
    errorMessage:
      options.errorMessage ??
      ((error, fallback) => getApiErrorMessage(error, fallback).replace(/^\w+: /, '')),
  };
}

export const SIGNUP_PHONE_OTP_PATH = '/auth/phone-otp';
export const GUEST_PHONE_OTP_PATH = '/reservations/guests/phone-otp';
export const RESTAURANT_PHONE_OTP_PATH = '/qr-orders/settings/phone-otp';

/**
 * Whether this server wants phone numbers verified with a WhatsApp code. False on local or staging
 * servers running with PHONE_VERIFICATION_DISABLED=true. `undefined` while loading or if the call
 * failed: callers treat that as "required", so a broken request never skips verification.
 */
export function usePhoneVerificationRequired(): boolean | undefined {
  const query = useQuery({
    queryKey: ['phone-verification-config'],
    queryFn: async () =>
      phoneVerificationConfigSchema.parse(
        (await api.get('/phone-verification/config', { errorDisplay: 'inline' })).data,
      ),
    staleTime: Infinity,
    retry: 1,
  });
  return query.data?.required;
}
