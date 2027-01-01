'use client';

import type { AdminLoginRequest, AdminProfile } from '@rms/api-contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';

import { getMe, login } from './api';
import { clearToken, getToken, setToken, subscribeToToken } from './token-store';

const ME_KEY = ['admin', 'me'];

type AdminSession = {
  /** `loading` until the browser's stored token is read and the admin is fetched. */
  status: 'loading' | 'signed-out' | 'signed-in' | 'error';
  admin: AdminProfile | null;
  signIn: (credentials: AdminLoginRequest) => Promise<void>;
  signOut: () => void;
  retry: () => void;
};

const AdminSessionContext = createContext<AdminSession | null>(null);

export function AuthProvider({ children }: { children: ReactNode }): ReactElement {
  const queryClient = useQueryClient();
  // `undefined` on the server and during hydration, where localStorage can't be read.
  const token = useSyncExternalStore<string | null | undefined>(
    subscribeToToken,
    getToken,
    () => undefined,
  );
  const me = useQuery({ queryKey: ME_KEY, queryFn: getMe, enabled: Boolean(token) });
  const { refetch } = me;

  // Covers sign-out, a 401 and a sign-out in another tab: nothing cached outlives the session.
  useEffect(() => {
    if (token === null) queryClient.clear();
  }, [token, queryClient]);

  const signIn = useCallback(
    async (credentials: AdminLoginRequest) => {
      const { accessToken, admin } = await login(credentials);
      queryClient.setQueryData(ME_KEY, admin);
      setToken(accessToken);
    },
    [queryClient],
  );

  const session = useMemo<AdminSession>(() => {
    const base = { signIn, signOut: clearToken, retry: () => void refetch() };
    if (token === undefined) return { ...base, status: 'loading', admin: null };
    if (token === null) return { ...base, status: 'signed-out', admin: null };
    if (me.data) return { ...base, status: 'signed-in', admin: me.data };
    return { ...base, status: me.isError && !me.isFetching ? 'error' : 'loading', admin: null };
  }, [token, me.data, me.isError, me.isFetching, signIn, refetch]);

  return <AdminSessionContext.Provider value={session}>{children}</AdminSessionContext.Provider>;
}

export function useAdminSession(): AdminSession {
  const session = useContext(AdminSessionContext);
  if (!session) throw new Error('useAdminSession must be used inside AuthProvider');
  return session;
}
