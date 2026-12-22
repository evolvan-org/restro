import type { AdminProfile } from '@rms/api-contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import type { ReactNode } from 'react';

import { api, getMe } from './api';
import { AuthProvider, useAdminSession } from './auth';

const TOKEN_KEY = 'rms-admin-token';
const ADMIN: AdminProfile = {
  id: '3f2b8c1e-5d4a-4b6c-8e7f-9a0b1c2d3e4f',
  name: 'Asha K.',
  email: 'asha@example.com',
  role: 'SUPER_ADMIN',
};

/** Stands in for the network only; interceptors, parsing and auth state all run for real. */
function respondWith(status: number, data: unknown): jest.Mock {
  const adapter = jest.fn((config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
    const response = { status, data, statusText: '', headers: {}, config };
    return status < 400
      ? Promise.resolve(response)
      : Promise.reject(new AxiosError('failed', undefined, config, null, response));
  });
  api.defaults.adapter = adapter;
  return adapter;
}

function renderSession() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useAdminSession(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <AuthProvider>{children}</AuthProvider>
      </QueryClientProvider>
    ),
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('admin session', () => {
  it('saves the token on sign-in and clears it on sign-out', async () => {
    respondWith(200, { accessToken: 'token-1', admin: ADMIN });
    const { result } = renderSession();
    expect(result.current.status).toBe('signed-out');

    await act(() => result.current.signIn({ email: ADMIN.email, password: 'secret' }));
    expect(localStorage.getItem(TOKEN_KEY)).toBe('token-1');
    expect(result.current).toMatchObject({ status: 'signed-in', admin: ADMIN });

    act(() => result.current.signOut());
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(result.current).toMatchObject({ status: 'signed-out', admin: null });
  });

  it('restores the admin from a stored token', async () => {
    localStorage.setItem(TOKEN_KEY, 'token-1');
    const adapter = respondWith(200, ADMIN);
    const { result } = renderSession();

    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    expect(adapter.mock.calls[0][0].headers.get('Authorization')).toBe('Bearer token-1');
  });

  it('signs out when the API refuses the token', async () => {
    localStorage.setItem(TOKEN_KEY, 'expired');
    respondWith(401, {});
    const { result } = renderSession();

    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('keeps the token when the server fails', async () => {
    localStorage.setItem(TOKEN_KEY, 'token-1');
    respondWith(503, {});
    const { result } = renderSession();

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(localStorage.getItem(TOKEN_KEY)).toBe('token-1');
  });

  it('ignores a late 401 for a token that has been replaced', async () => {
    localStorage.setItem(TOKEN_KEY, 'old');
    api.defaults.adapter = (config) => {
      localStorage.setItem(TOKEN_KEY, 'new');
      const response = { status: 401, data: {}, statusText: '', headers: {}, config };
      return Promise.reject(new AxiosError('failed', undefined, config, null, response));
    };

    await expect(getMe()).rejects.toThrow();
    expect(localStorage.getItem(TOKEN_KEY)).toBe('new');
  });
});
