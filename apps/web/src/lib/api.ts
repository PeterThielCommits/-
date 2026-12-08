/**
 * REST layer helpers: uniform success/error envelopes, demo-role resolution and RBAC.
 *
 * Success: { data: ..., meta: { api_version, generated_at, demo_now } }
 * Error:   { error: { code, message, details? }, meta: {...} }
 */

import { NextResponse } from 'next/server';
import { PLATFORM, can, DEMO_ROLES, type DemoRole, type Permission } from '../core/config';
import { ensureReady } from './db';
import { getClinicContext } from '../core/context';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function resolveRole(request: Request): DemoRole {
  const header = request.headers.get('x-medflow-role');
  if (header && DEMO_ROLES.includes(header as DemoRole)) return header as DemoRole;
  const cookie = request.headers.get('cookie') ?? '';
  const match = cookie.match(/medflow_role=([a-z_]+)/);
  if (match && DEMO_ROLES.includes(match[1] as DemoRole)) return match[1] as DemoRole;
  return 'ops_director';
}

export function requirePermission(role: DemoRole, permission: Permission): void {
  if (!can(role, permission)) {
    throw new ApiError(
      'forbidden',
      `Недостаточно прав: роль «${role}» не может выполнить это действие.`,
      403,
      { role, required_permission: permission },
    );
  }
}

export async function apiMeta() {
  const ctx = await getClinicContext();
  return {
    api_version: PLATFORM.apiVersion,
    generated_at: new Date().toISOString(),
    demo_now: ctx.demoNow,
    dataset_version: ctx.datasetVersion,
    ml_enabled: ctx.mlEnabled,
  };
}

export async function ok<T>(data: T, status = 200, extraHeaders?: Record<string, string>) {
  const meta = await apiMeta();
  return NextResponse.json({ data, meta }, { status, headers: extraHeaders });
}

/**
 * Domain errors from `src/core/*` (DecisionError, UnmetError, PatientError…) carry their own
 * `code` and HTTP `status`; they are mapped 1:1 without core depending on Next.js.
 */
function isDomainError(error: unknown): error is Error & { code: string; status: number; details?: unknown } {
  if (!(error instanceof Error)) return false;
  const candidate = error as unknown as { code?: unknown; status?: unknown };
  return (
    typeof candidate.code === 'string' &&
    typeof candidate.status === 'number' &&
    candidate.status >= 400 &&
    candidate.status < 500
  );
}

/** Parses and validates a JSON body; any failure is a 422 with field-level details. */
export async function parseBody<T>(request: Request, schema: { safeParse(input: unknown): { success: true; data: T } | { success: false; error: { flatten(): unknown } } }, message: string): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError('invalid_body', message, 422);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError('invalid_body', message, 422, parsed.error.flatten());
  }
  return parsed.data;
}

export async function fail(error: unknown) {
  if (error instanceof ApiError || isDomainError(error)) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message, details: error.details ?? null } },
      { status: error.status },
    );
  }
  const message = error instanceof Error ? error.message : 'Неизвестная ошибка';
  const isMissingTable = /relation .* does not exist|no such table/i.test(message);
  const isModel = /artifact|model/i.test(message) && /unavailable|missing|undefined/i.test(message);
  const status = isMissingTable ? 503 : isModel ? 503 : 500;
  return NextResponse.json(
    {
      error: {
        code: isMissingTable ? 'database_not_ready' : isModel ? 'model_error' : 'internal_error',
        message:
          status === 503
            ? 'Сервис временно недоступен. Попробуйте повторить запрос через несколько секунд.'
            : 'Внутренняя ошибка сервера. Детали записаны в журнал.',
        details: process.env.NODE_ENV === 'production' ? null : message,
      },
    },
    { status },
  );
}

/** Wraps a route handler with bootstrapping and uniform error handling. */
export function route<T extends unknown[]>(
  handler: (request: Request, ...rest: T) => Promise<Response>,
) {
  return async (request: Request, ...rest: T): Promise<Response> => {
    try {
      await ensureReady();
      return await handler(request, ...rest);
    } catch (error) {
      if (process.env.NODE_ENV !== 'test') {
        console.error('[api]', error);
      }
      return fail(error);
    }
  };
}

export const NO_STORE_HEADERS = {
  'cache-control': 'no-store, max-age=0',
};
