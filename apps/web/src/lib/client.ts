/** Typed browser API client with the demo-role header and uniform error parsing. */

export interface ApiEnvelope<T> {
  data: T;
  meta: {
    api_version: string;
    generated_at: string;
    demo_now: string;
    dataset_version: string;
    ml_enabled: boolean;
  };
}

export class ApiClientError extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(message: string, code: string, status: number, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

let activeRole = 'ops_director';

export function setActiveRole(role: string) {
  activeRole = role;
}

export function getActiveRole(): string {
  return activeRole;
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export function buildQuery(params?: Query): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}

async function request<T>(path: string, init: RequestInit & { params?: Query } = {}): Promise<T> {
  const { params, ...rest } = init;
  const url = `/api/v1${path}${buildQuery(params)}`;
  const response = await fetch(url, {
    ...rest,
    headers: {
      'content-type': 'application/json',
      'x-medflow-role': activeRole,
      ...(rest.headers ?? {}),
    },
    cache: 'no-store',
  });

  const text = await response.text();
  let payload: any = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error = payload?.error;
    throw new ApiClientError(
      error?.message ?? `Запрос не выполнен (${response.status})`,
      error?.code ?? 'http_error',
      response.status,
      error?.details,
    );
  }
  return (payload?.data ?? payload) as T;
}

export function apiGet<T>(path: string, params?: Query): Promise<T> {
  return request<T>(path, { method: 'GET', params });
}

export function apiPost<T>(path: string, body?: unknown, params?: Query): Promise<T> {
  return request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), params });
}

export function apiPatch<T>(path: string, body?: unknown, params?: Query): Promise<T> {
  return request<T>(path, { method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body), params });
}

export function apiDelete<T>(path: string, params?: Query): Promise<T> {
  return request<T>(path, { method: 'DELETE', params });
}
