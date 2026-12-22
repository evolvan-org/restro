import {
  type AdminLoginRequest,
  type AdminLoginResponse,
  adminLoginResponseSchema,
  type AdminProfile,
  adminProfileSchema,
} from '@rms/api-contract';
import axios, { isAxiosError } from 'axios';

import { clearToken, getToken } from './token-store';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

export const api = axios.create({ baseURL: API_URL });

api.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.set('Authorization', `Bearer ${token}`);
  return config;
});

/**
 * A 401 ends the session; the `(app)` guard then sends the admin to `/login`. Only the token that
 * was refused is cleared, so a late 401 from an old session can't end a new one.
 */
api.interceptors.response.use(undefined, (error: unknown) => {
  if (isAxiosError(error) && error.response?.status === 401) {
    const token = getToken();
    if (token && error.config?.headers.get('Authorization') === `Bearer ${token}`) clearToken();
  }
  return Promise.reject(error);
});

export async function login(body: AdminLoginRequest): Promise<AdminLoginResponse> {
  const { data } = await api.post<unknown>('/admin/auth/login', body);
  return adminLoginResponseSchema.parse(data);
}

export async function getMe(): Promise<AdminProfile> {
  const { data } = await api.get<unknown>('/admin/auth/me');
  return adminProfileSchema.parse(data);
}
