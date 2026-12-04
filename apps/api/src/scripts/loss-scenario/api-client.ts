/** Minimal HTTP client for the running API: one session per seeded login, re-login on 401. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly method: string,
    readonly path: string,
    readonly body: unknown,
  ) {
    super(`${method} ${path} → ${status} ${JSON.stringify(body)}`);
    this.name = 'ApiError';
  }
}

export class ApiSession {
  private token: string | null = null;
  calls = 0;

  constructor(
    private readonly baseUrl: string,
    readonly email: string,
    private readonly password: string,
  ) {}

  async login(): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: this.email, password: this.password }),
    });
    const body = (await response.json().catch(() => null)) as { accessToken?: string } | null;
    if (!response.ok || !body?.accessToken) {
      throw new ApiError(response.status, 'POST', `/auth/login (${this.email})`, body);
    }
    this.token = body.accessToken;
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  post<T>(path: string, body: unknown = {}): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body);
  }

  put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PUT', path, body);
  }

  delete<T>(path: string): Promise<T> {
    return this.request<T>('DELETE', path);
  }

  /** Multipart upload (waste photos). */
  upload<T>(path: string, form: () => FormData): Promise<T> {
    return this.send<T>('POST', path, () => ({ body: form(), headers: {} }));
  }

  private request<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.send<T>(method, path, () => ({
      body: body === undefined ? undefined : JSON.stringify(body),
      headers:
        body === undefined
          ? ({} as Record<string, string>)
          : { 'content-type': 'application/json' },
    }));
  }

  private async send<T>(
    method: string,
    path: string,
    build: () => { body: string | FormData | undefined; headers: Record<string, string> },
    retried = false,
  ): Promise<T> {
    if (!this.token) await this.login();
    const { body, headers } = build();
    this.calls += 1;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { ...headers, authorization: `Bearer ${this.token}` },
      body,
    });
    if (response.status === 401 && !retried) {
      await this.login();
      return this.send<T>(method, path, build, true);
    }
    const text = await response.text();
    const parsed: unknown = text ? JSON.parse(text) : null;
    if (!response.ok) throw new ApiError(response.status, method, path, parsed);
    return parsed as T;
  }
}
