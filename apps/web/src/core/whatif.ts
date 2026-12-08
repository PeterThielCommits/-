/**
 * What-if capacity model — a transparent, deterministic scenario calculator.
 *
 * Levers (all relative to the *current* baseline read from the database):
 *   work_time_pct      change of doctors' available working time
 *   appointments_pct   change of demand (number of bookings)
 *   no_show_pct        scenario no-show share (absolute, 0…60)
 *   recovery_pct       share of cancelled slots re-filled from the waitlist
 *   resources_pct      change of room/resource capacity
 *
 * Rules the model never breaks:
 *   • no overbooking — scheduled minutes are capped at effective capacity, the excess is
 *     reported as an unserved deficit, never silently booked;
 *   • effective capacity = min(doctor minutes, room minutes): a doctor without a room
 *     cannot see patients, so extra shifts alone do not help if rooms are the bottleneck;
 *   • recovered visits are bounded by what the waitlist can actually supply and by the
 *     free capacity that exists;
 *   • the economic effect uses a *price assumption supplied by the manager* — the synthetic
 *     dataset contains no tariffs, so none is invented here.
 *
 * Output is a scenario estimate, not a proven result: the assumptions are returned with it.
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import type { Filters } from './filters';
import { addDays, dayStartMs } from '../lib/time';

export interface WhatIfBaseline {
  /** Doctors' available minutes in the 7-day horizon. */
  doctor_minutes: number;
  /** Minutes the rooms are open in the horizon (first shift start → last shift end per room-day). */
  room_minutes: number;
  /** Bookings in the horizon and their total minutes. */
  appointments: number;
  booked_minutes: number;
  /** Historical (last 28 days) shares, 0…1; null when there is not enough history. */
  no_show_rate: number | null;
  cancellation_rate: number | null;
  /** Active waitlist entries and their total required minutes. */
  waitlist_entries: number;
  waitlist_minutes: number;
}

export interface WhatIfInput {
  work_time_pct: number;
  appointments_pct: number;
  /** Scenario no-show share in percent; null = keep the historical rate. */
  no_show_pct: number | null;
  recovery_pct: number;
  resources_pct: number;
  /** Price assumption per completed visit, ₸. */
  price_per_visit: number;
}

export interface WhatIfState {
  demand_visits: number;
  demand_minutes: number;
  capacity_minutes: number;
  scheduled_visits: number;
  scheduled_minutes: number;
  deficit_visits: number;
  deficit_minutes: number;
  cancelled_visits: number;
  recovered_visits: number;
  completed_visits: number;
  planned_utilization: number | null;
  actual_utilization: number | null;
  revenue: number;
  bottleneck: 'doctors' | 'rooms' | 'none';
}

export interface WhatIfResult {
  before: WhatIfState;
  after: WhatIfState;
  delta: {
    completed_visits: number;
    deficit_visits: number;
    actual_utilization: number | null;
    revenue: number;
  };
  assumptions: string[];
  warnings: string[];
  input: WhatIfInput;
  baseline: WhatIfBaseline;
}

export const WHATIF_LIMITS = {
  work_time_pct: [-30, 30],
  appointments_pct: [-30, 50],
  no_show_pct: [0, 60],
  recovery_pct: [0, 100],
  resources_pct: [-30, 50],
  price_per_visit: [0, 1_000_000],
} as const;

export const DEFAULT_WHATIF: WhatIfInput = {
  work_time_pct: 0,
  appointments_pct: 0,
  no_show_pct: null,
  recovery_pct: 0,
  resources_pct: 0,
  price_per_visit: 10_000,
};

/** Rejects out-of-range input explicitly instead of silently clamping it. */
export function validateWhatIf(raw: Record<string, unknown>): { input: WhatIfInput; errors: string[] } {
  const errors: string[] = [];
  const input: WhatIfInput = { ...DEFAULT_WHATIF };
  for (const key of Object.keys(WHATIF_LIMITS) as Array<keyof typeof WHATIF_LIMITS>) {
    const value = raw[key];
    if (value === undefined) continue;
    if (key === 'no_show_pct' && value === null) {
      input.no_show_pct = null;
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push(`${key}: ожидается число`);
      continue;
    }
    const [min, max] = WHATIF_LIMITS[key];
    if (value < min || value > max) {
      errors.push(`${key}: допустимо от ${min} до ${max}`);
      continue;
    }
    (input as unknown as Record<string, number | null>)[key] = value;
  }
  return { input, errors };
}

function state(
  baseline: WhatIfBaseline,
  params: { work: number; appointments: number; resources: number; noShow: number; cancel: number; recovery: number; price: number },
): WhatIfState {
  const avgDuration = baseline.appointments > 0 ? baseline.booked_minutes / baseline.appointments : 0;
  const doctorCap = Math.max(0, baseline.doctor_minutes * (1 + params.work));
  const roomCap = Math.max(0, baseline.room_minutes * (1 + params.resources));
  const capacity = Math.min(doctorCap, roomCap);
  const bottleneck: WhatIfState['bottleneck'] =
    doctorCap === roomCap ? 'none' : doctorCap < roomCap ? 'doctors' : 'rooms';

  const demandVisits = Math.max(0, baseline.appointments * (1 + params.appointments));
  const demandMinutes = demandVisits * avgDuration;
  // No overbooking: never schedule more than the capacity allows.
  const scheduledMinutes = Math.min(demandMinutes, capacity);
  const scheduledVisits = avgDuration > 0 ? scheduledMinutes / avgDuration : 0;
  const deficitMinutes = Math.max(0, demandMinutes - capacity);
  const deficitVisits = avgDuration > 0 ? deficitMinutes / avgDuration : 0;

  const cancelledVisits = scheduledVisits * params.cancel;
  // Recovery is bounded by the waitlist supply and by the capacity actually freed or idle.
  const waitlistVisits = avgDuration > 0 ? baseline.waitlist_minutes / avgDuration : 0;
  const freeVisits = avgDuration > 0 ? Math.max(0, capacity - scheduledMinutes) / avgDuration : 0;
  const recoverable = cancelledVisits + freeVisits;
  const recoveredVisits = Math.min(cancelledVisits * params.recovery, waitlistVisits, recoverable);

  const completed = scheduledVisits * (1 - params.cancel) * (1 - params.noShow) + recoveredVisits * (1 - params.noShow);
  const plannedMinutes = scheduledMinutes;
  const actualMinutes = completed * avgDuration;
  return {
    demand_visits: demandVisits,
    demand_minutes: demandMinutes,
    capacity_minutes: capacity,
    scheduled_visits: scheduledVisits,
    scheduled_minutes: plannedMinutes,
    deficit_visits: deficitVisits,
    deficit_minutes: deficitMinutes,
    cancelled_visits: cancelledVisits,
    recovered_visits: recoveredVisits,
    completed_visits: completed,
    planned_utilization: capacity > 0 ? plannedMinutes / capacity : null,
    actual_utilization: capacity > 0 ? actualMinutes / capacity : null,
    revenue: completed * params.price,
    bottleneck,
  };
}

export function runWhatIf(baseline: WhatIfBaseline, input: WhatIfInput): WhatIfResult {
  const warnings: string[] = [];
  const assumptions: string[] = [];

  const histNoShow = baseline.no_show_rate;
  const histCancel = baseline.cancellation_rate;
  if (histNoShow === null) warnings.push('Недостаточно истории для доли неявок: принято 0% — сценарий оптимистичен.');
  if (histCancel === null) warnings.push('Недостаточно истории для доли отмен: принято 0% — восстановление слотов не даст эффекта.');
  if (baseline.appointments === 0) warnings.push('В горизонте нет записей: средняя длительность визита неизвестна, расчёт нулевой.');

  const baseNoShow = histNoShow ?? 0;
  const baseCancel = histCancel ?? 0;
  const scenarioNoShow = input.no_show_pct === null ? baseNoShow : input.no_show_pct / 100;

  const before = state(baseline, {
    work: 0, appointments: 0, resources: 0, noShow: baseNoShow, cancel: baseCancel, recovery: 0, price: input.price_per_visit,
  });
  const after = state(baseline, {
    work: input.work_time_pct / 100,
    appointments: input.appointments_pct / 100,
    resources: input.resources_pct / 100,
    noShow: scenarioNoShow,
    cancel: baseCancel,
    recovery: input.recovery_pct / 100,
    price: input.price_per_visit,
  });

  if (after.bottleneck === 'rooms' && input.work_time_pct > 0) {
    warnings.push('Узкое место — кабинеты: дополнительное время врачей не превращается в приёмы, пока не хватает кабинетов.');
  }
  if (after.deficit_visits > before.deficit_visits + 0.5) {
    warnings.push(`Сценарий создаёт дефицит ${Math.round(after.deficit_visits)} визитов: записей больше, чем мощности (овербукинг не допускается).`);
  }
  if (input.recovery_pct > 0 && after.recovered_visits < (after.cancelled_visits * input.recovery_pct) / 100 - 0.5) {
    warnings.push('Восстановление ограничено листом ожидания или свободной мощностью — заданная доля недостижима.');
  }

  assumptions.push(
    'Базовая линия — текущие данные БД на 7 дней вперёд; доли неявок и отмен — за последние 28 дней.',
    'Мощность = min(минуты врачей, минуты работы кабинетов); записей сверх мощности не создаётся (овербукинга нет).',
    'Средняя длительность визита постоянна и равна текущей по выбранному срезу.',
    'Отменённые слоты заполняются только пациентами из листа ожидания и только в пределах его объёма.',
    `Цена визита ${input.price_per_visit.toLocaleString('ru-RU')} ₸ — допущение руководителя: в синтетических данных тарифов нет.`,
    'BEFORE — текущая ситуация без восстановления слотов; AFTER — сценарий с заданными рычагами.',
  );

  return {
    before,
    after,
    delta: {
      completed_visits: after.completed_visits - before.completed_visits,
      deficit_visits: after.deficit_visits - before.deficit_visits,
      actual_utilization:
        after.actual_utilization !== null && before.actual_utilization !== null
          ? after.actual_utilization - before.actual_utilization
          : null,
      revenue: after.revenue - before.revenue,
    },
    assumptions,
    warnings,
    input,
    baseline,
  };
}

/** Reads the scenario baseline from the database for the 7-day horizon and the chosen slice. */
export async function loadWhatIfBaseline(filters: Pick<Filters, 'branch' | 'specialty'>, ctxIn?: ClinicContext): Promise<WhatIfBaseline> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const from = new Date(dayStartMs(addDays(ctx.anchorDate, 1))).toISOString();
  const to = new Date(dayStartMs(addDays(ctx.anchorDate, 8))).toISOString();
  const histFrom = new Date(dayStartMs(addDays(ctx.anchorDate, -28))).toISOString();
  const histTo = new Date(dayStartMs(ctx.anchorDate)).toISOString();
  const slice = [filters.branch, filters.specialty];

  const [doctor, room, booked, history, waitlist] = await Promise.all([
    db.query<{ minutes: number }>(
      `SELECT COALESCE(sum(s.capacity_minutes), 0)::int AS minutes FROM shifts s JOIN doctors d ON d.doctor_id = s.doctor_id
       WHERE s.starts_at >= $1 AND s.starts_at < $2 AND s.availability_status = 'available'
         AND ($3::text IS NULL OR s.branch_id = $3) AND ($4::text IS NULL OR d.specialty = $4)`,
      [from, to, ...slice],
    ),
    db.query<{ minutes: number }>(
      `WITH win AS (
         SELECT s.room_id, s.day, min(s.starts_at) AS st, max(s.ends_at) AS en
         FROM shifts s JOIN doctors d ON d.doctor_id = s.doctor_id
         WHERE s.starts_at >= $1 AND s.starts_at < $2 AND s.availability_status = 'available'
           AND ($3::text IS NULL OR s.branch_id = $3) AND ($4::text IS NULL OR d.specialty = $4)
         GROUP BY s.room_id, s.day)
       SELECT COALESCE(sum(extract(epoch FROM en - st) / 60), 0)::int AS minutes FROM win`,
      [from, to, ...slice],
    ),
    db.query<{ n: number; minutes: number }>(
      `SELECT count(*)::int AS n, COALESCE(sum(duration_minutes), 0)::int AS minutes FROM appointments
       WHERE status = 'scheduled' AND scheduled_start_at >= $1 AND scheduled_start_at < $2
         AND ($3::text IS NULL OR branch_id = $3) AND ($4::text IS NULL OR specialty = $4)`,
      [from, to, ...slice],
    ),
    db.query<{ total: number; cancelled: number; attended: number; no_show: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              count(*) FILTER (WHERE status = 'attended')::int AS attended,
              count(*) FILTER (WHERE status = 'no_show')::int AS no_show
       FROM appointments WHERE scheduled_start_at >= $1 AND scheduled_start_at < $2
         AND ($3::text IS NULL OR branch_id = $3) AND ($4::text IS NULL OR specialty = $4)`,
      [histFrom, histTo, ...slice],
    ),
    db.query<{ n: number; minutes: number }>(
      `SELECT count(*)::int AS n, COALESCE(sum(required_duration_minutes), 0)::int AS minutes FROM waitlist
       WHERE status = 'active' AND ($1::text IS NULL OR branch_id = $1) AND ($2::text IS NULL OR specialty = $2)`,
      slice,
    ),
  ]);
  const h = history[0];
  const outcomes = Number(h?.attended ?? 0) + Number(h?.no_show ?? 0);
  return {
    doctor_minutes: Number(doctor[0]?.minutes ?? 0),
    room_minutes: Number(room[0]?.minutes ?? 0),
    appointments: Number(booked[0]?.n ?? 0),
    booked_minutes: Number(booked[0]?.minutes ?? 0),
    no_show_rate: outcomes >= 30 ? Number(h.no_show) / outcomes : null,
    cancellation_rate: Number(h?.total ?? 0) >= 30 ? Number(h.cancelled) / Number(h.total) : null,
    waitlist_entries: Number(waitlist[0]?.n ?? 0),
    waitlist_minutes: Number(waitlist[0]?.minutes ?? 0),
  };
}
