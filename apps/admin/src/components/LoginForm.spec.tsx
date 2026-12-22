import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';

import { api } from '@/lib/api';
import { AuthProvider } from '@/lib/auth';

import { LoginForm } from './LoginForm';

function renderForm(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>
        <LoginForm />
      </AuthProvider>
    </QueryClientProvider>,
  );
}

async function submit(email: string, password: string): Promise<void> {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Work email'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('LoginForm', () => {
  it('rejects an invalid email without calling the API', async () => {
    const adapter = jest.fn();
    api.defaults.adapter = adapter;
    renderForm();

    await submit('not-an-email', 'secret');

    expect((await screen.findByRole('alert')).textContent).toMatch(/email/i);
    expect(screen.getByLabelText('Work email').getAttribute('aria-invalid')).toBe('true');
    expect(adapter).not.toHaveBeenCalled();
  });

  it('shows an inline error when the credentials are wrong', async () => {
    api.defaults.adapter = (config) => {
      const response = { status: 401, data: {}, statusText: '', headers: {}, config };
      return Promise.reject(new AxiosError('failed', undefined, config, null, response));
    };
    renderForm();

    await submit('asha@example.com', 'wrong');

    expect((await screen.findByRole('alert')).textContent).toMatch(/don't match/);
  });
});
