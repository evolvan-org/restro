import type { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { getApiErrorCode } from '@/lib/api-error';
import { emitPaywall } from '@/lib/paywall-events';
import store from '@/store';
import { useLogout } from '@/store/hooks/auth';

/** The API's standard error envelope (see the global HttpExceptionFilter). */
type ApiErrorBody = { message?: string; code?: string };

/** Handled by routing (to onboarding / change-password), so a toast on top would only add noise. */
const SETUP_CODES = new Set(['ONBOARDING_REQUIRED', 'PASSWORD_CHANGE_REQUIRED']);

/** Shown in the manager approval dialog, which asks for a PIN or says it was wrong. */
const APPROVAL_CODES = new Set(['APPROVAL_REQUIRED', 'APPROVAL_INVALID']);

const FORBIDDEN_FALLBACK = 'You do not have permission to perform this action';
const SERVER_ERROR_MESSAGE = 'Something went wrong. Please try again.';

/**
 * Registers interceptors on the shared axios instance. Mounted once from the
 * app shell:
 *
 * - **request** — injects `Authorization: Bearer <accessToken>` on every
 *   request. The token is read live via `store.getState()` (not a React
 *   selector), so each request always carries the current token without the
 *   interceptor needing to re-register when it changes.
 * - **response** — on a 401 the session is stale, so we clear auth + cached
 *   server data, bouncing the user back to login. A 402 `SUBSCRIPTION_REQUIRED` (the plan has
 *   lapsed) opens the paywall dialog.
 *
 * Interceptors are ejected on unmount so fast-refresh / remounts don't stack
 * duplicates on the singleton instance.
 *
 * Returns `true` once the interceptors are installed. Children's effects run
 * before their parent's, so a query in the tree would otherwise fire before
 * this effect and go out without a token (401 on a refresh of a protected
 * page). The caller must hold back rendering children until this is `true`.
 */
export default function useSetupAxios(instance: AxiosInstance): boolean {
  const [isReady, setIsReady] = useState(false);
  // `useLogout` returns a fresh closure each render; keep it in a ref so the
  // effect can register interceptors once (`[instance]`) yet always call the
  // latest logout.
  const logout = useLogout();
  const logoutRef = useRef(logout);
  logoutRef.current = logout;

  useEffect(() => {
    const requestInterceptor = instance.interceptors.request.use(
      (config: InternalAxiosRequestConfig) => {
        const {
          auth: { accessToken },
        } = store.getState();

        if (accessToken) {
          config.headers.Authorization = `Bearer ${accessToken}`;
        }

        return config;
      },
      (error: AxiosError) => Promise.reject(error),
    );

    const responseInterceptor = instance.interceptors.response.use(
      (response) => response,
      (error: AxiosError) => {
        const status = error.response?.status;

        if (
          status === 402 &&
          getApiErrorCode(error) === 'SUBSCRIPTION_REQUIRED' &&
          !error.config?.background
        ) {
          emitPaywall();
        }

        if (status === 401) {
          logoutRef.current();
        } else if (error.config?.errorDisplay === 'inline') {
          // The query consumer owns presentation; authentication still logs out above.
          return Promise.reject(error);
        } else if (status === 403) {
          // Authorization denied on an action — surface the reason (AC4).
          const body = error.response?.data as ApiErrorBody | undefined;
          if (!(body?.code && (SETUP_CODES.has(body.code) || APPROVAL_CODES.has(body.code)))) {
            toast.error(body?.message ?? FORBIDDEN_FALLBACK);
          }
        } else if (status !== undefined && status >= 500) {
          toast.error(SERVER_ERROR_MESSAGE);
        }

        return Promise.reject(error);
      },
    );

    setIsReady(true);

    return () => {
      instance.interceptors.request.eject(requestInterceptor);
      instance.interceptors.response.eject(responseInterceptor);
    };
  }, [instance]);

  return isReady;
}
