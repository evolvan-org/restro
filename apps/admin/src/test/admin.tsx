import type { AdminProfile } from '@rms/api-contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { AxiosError, type AxiosResponse } from 'axios';
import type { ReactElement } from 'react';

import { api } from '@/lib/api';
import { AuthProvider } from '@/lib/auth';

export type ApiCall = { method: string; url: string; params: unknown; body: unknown };
type Reply = { status?: number; data: unknown };

/**
 * Renders a signed-in screen against a stand-in for the network only: hooks, contract parsing and
 * interceptors all run for real. Returns the calls made, without the sign-in check.
 */
export function renderAsAdmin(
  ui: ReactElement,
  role: AdminProfile['role'],
  reply: (call: ApiCall) => Reply,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
): ApiCall[] {
  const calls: ApiCall[] = [];
  localStorage.setItem('rms-admin-token', 'token-1');
  api.defaults.adapter = (config) => {
    const call: ApiCall = {
      method: (config.method ?? 'get').toUpperCase(),
      url: config.url ?? '',
      params: config.params,
      body: typeof config.data === 'string' ? JSON.parse(config.data) : undefined,
    };
    const isMe = call.url === '/admin/auth/me';
    if (!isMe) calls.push(call);
    const { status = 200, data } = isMe
      ? {
          data: {
            id: '3f2b8c1e-5d4a-4b6c-8e7f-9a0b1c2d3e4f',
            name: 'Asha K.',
            email: 'asha@example.com',
            role,
          },
        }
      : reply(call);
    const response: AxiosResponse = { status, data, statusText: '', headers: {}, config };
    return status < 400
      ? Promise.resolve(response)
      : Promise.reject(new AxiosError('failed', undefined, config, null, response));
  };
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>{ui}</AuthProvider>
    </QueryClientProvider>,
  );
  return calls;
}

/** Skips user-event's per-step timers and style checks, which dominate on screens this size. */
export function setupUser(): UserEvent {
  return userEvent.setup({ delay: null, pointerEventsCheck: 0 });
}

/** Replaces a field's text in one step; typing key by key re-renders the whole form each time. */
export async function fill(label: string, value: string): Promise<void> {
  const user = setupUser();
  const input = await screen.findByLabelText(label);
  await user.clear(input);
  await user.paste(value);
}

export function apiError(status: number, message: string): Reply {
  return {
    status,
    data: {
      statusCode: status,
      message,
      error: 'Error',
      timestamp: '2026-12-22T10:00:00.000Z',
      path: '/admin',
    },
  };
}
