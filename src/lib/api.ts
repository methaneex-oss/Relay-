let memoryAuthToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export function setOnUnauthorized(cb: () => void): void {
  onUnauthorizedCallback = cb;
}

export class ApiError extends Error {
  status: number;
  category?: string;
  retryable?: boolean;
  payload?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    category?: string,
    retryable?: boolean,
    payload?: Record<string, unknown>
  ) {
    super(message);
    this.status = status;
    this.category = category;
    this.retryable = retryable;
    this.payload = payload;
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'UniversalAgentBridge');
  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401) {
    onUnauthorizedCallback?.();
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let errBody: Record<string, unknown> & { error?: string; category?: string; retryable?: boolean } = {};
    if (contentType.includes('application/json')) {
      errBody = await res.json().catch(() => ({}));
    } else {
      errBody = { error: await res.text().catch(() => res.statusText) };
    }
    throw new ApiError(
      errBody.error || `Request failed (${res.status})`,
      res.status,
      errBody.category,
      errBody.retryable,
      errBody
    );
  }

  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export function buildWsUrl(wsPath: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = `${proto}//${window.location.host}${wsPath}`;
  if (memoryAuthToken) {
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}token=${encodeURIComponent(memoryAuthToken)}`;
  }
  return base;
}
