/** Query-string filters: parsing, defaults and validation (shared by every endpoint). */

import { z } from 'zod';
import { addDays, dayStartMs, diffDays } from '../lib/time';
import type { ClinicContext } from './context';

const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ожидается дата в формате YYYY-MM-DD');

export interface Filters {
  branch: string | null;
  specialty: string | null;
  from: string;
  to: string;
  fromMs: number;
  toMs: number;
  days: number;
  label: string;
  /** Non-fatal filter corrections (shown in the UI instead of silently ignoring input). */
  warnings: string[];
}

export function parseFilters(searchParams: URLSearchParams, ctx: ClinicContext): Filters {
  const warnings: string[] = [];
  const earliest = ctx.historyStart || ctx.anchorDate;
  const latest = addDays(ctx.anchorDate, 14);

  let from = searchParams.get('from') ?? addDays(ctx.anchorDate, -6);
  let to = searchParams.get('to') ?? ctx.anchorDate;

  const fromValid = daySchema.safeParse(from).success;
  const toValid = daySchema.safeParse(to).success;
  if (!fromValid) warnings.push(`Некорректная дата «from» (${from}) — использован период по умолчанию`);
  if (!toValid) warnings.push(`Некорректная дата «to» (${to}) — использован период по умолчанию`);
  if (!fromValid) from = addDays(ctx.anchorDate, -6);
  if (!toValid) to = ctx.anchorDate;

  if (diffDays(to, from) < 0) {
    warnings.push('Дата начала периода позже даты окончания — даты переставлены');
    [from, to] = [to, from];
  }
  if (diffDays(from, earliest) < 0) {
    from = earliest;
    warnings.push(`Период ограничен началом истории данных (${earliest})`);
  }
  if (diffDays(to, latest) > 0) {
    to = latest;
    warnings.push(`Период ограничен горизонтом данных (${latest})`);
  }
  if (diffDays(to, from) > 92) {
    from = addDays(to, -92);
    warnings.push('Максимальный период анализа — 92 дня');
  }

  const branch = sanitize(searchParams.get('branch'));
  const specialty = sanitize(searchParams.get('specialty'));

  return {
    branch,
    specialty,
    from,
    to,
    fromMs: dayStartMs(from),
    toMs: dayStartMs(addDays(to, 1)),
    days: diffDays(to, from) + 1,
    label: `${from} … ${to}`,
    warnings,
  };
}

function sanitize(value: string | null): string | null {
  if (!value || value === 'all' || value === '*') return null;
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(value)) return null;
  return value;
}

export const appointmentQuerySchema = z.object({
  status: z.enum(['all', 'scheduled', 'attended', 'no_show', 'cancelled']).default('all'),
  risk: z.enum(['all', 'low', 'medium', 'high']).default('all'),
  q: z.string().max(64).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  sort: z.enum(['start_asc', 'start_desc', 'risk_desc', 'risk_asc']).default('start_asc'),
  scope: z.enum(['all', 'upcoming', 'history']).default('all'),
});

export type AppointmentQuery = z.infer<typeof appointmentQuerySchema>;

export class QueryValidationError extends Error {
  details: unknown;
  constructor(message: string, details: unknown) {
    super(message);
    this.details = details;
  }
}

/**
 * Strict parsing for the API: an unknown enum value or `page=0` must fail loudly with the
 * documented `validation_error` envelope, never be silently replaced by defaults.
 */
export function parseAppointmentQuery(searchParams: URLSearchParams): AppointmentQuery {
  const raw = Object.fromEntries(searchParams.entries());
  const parsed = appointmentQuerySchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new QueryValidationError(
      `Некорректный параметр «${first?.path.join('.') ?? 'query'}»: ${first?.message ?? 'недопустимое значение'}`,
      parsed.error.flatten(),
    );
  }
  return parsed.data;
}
