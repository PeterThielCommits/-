/**
 * План смен: сопоставление прогноза спроса с реальной мощностью на 7 дней вперёд.
 *
 * Дашборд отвечает «что происходит», прогноз — «сколько придёт», мощности — «сколько можем».
 * Этот модуль сводит их в один ответ на вопрос руководителя: **где именно не хватит смен и
 * сколько их нужно добавить**. Считаем в минутах, а не в «визитах»: 30 визитов по 15 минут и
 * 30 визитов по 40 минут требуют разной мощности.
 *
 * Допущения (возвращаются в ответе, а не прячутся в коде):
 *   • длительность визита — историческое среднее по специальности за 90 дней;
 *   • одна дополнительная смена = 480 минут (8 часов) приёма;
 *   • спрос распределяется по специальностям пропорционально прогнозу (breakdown прогноза).
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import type { Filters } from './filters';
import { getForecast } from './forecast';
import { SPECIALTY_LABELS } from './config';
import { addDays, isoWeekday } from '../lib/time';

export interface PlanDay {
  date: string;
  weekday: number;
  visits: number;
  visits_baseline: number;
  demand_minutes: number;
  available_minutes: number;
  booked_minutes: number;
  free_slots: number;
  utilization: number | null;
  gap_minutes: number;
  shifts_needed: number;
  /** Сколько прогнозных визитов некуда поставить: спрос минус свободные слоты. */
  slot_gap: number;
  slots_needed: number;
  status: 'ok' | 'tight' | 'deficit';
}

export interface PlanSpecialty {
  specialty: string;
  specialty_name: string;
  visits: number;
  avg_duration_minutes: number;
  demand_minutes: number;
  capacity_minutes: number;
  gap_minutes: number;
  shifts_needed: number;
}

export interface ShiftPlan {
  meta: {
    from: string;
    to: string;
    days: number;
    demo_now: string;
    ml_enabled: boolean;
    forecast_method: string;
    degraded: boolean;
    shift_minutes: number;
    avg_duration_minutes: number;
    generated_at: string;
  };
  summary: {
    demand_visits: number;
    demand_minutes: number;
    capacity_minutes: number;
    booked_minutes: number;
    gap_minutes: number;
    coverage_pct: number;
    deficit_days: number;
    tight_days: number;
    extra_shifts: number;
    extra_minutes: number;
    slot_gap: number;
    slots_needed: number;
    slot_deficit_days: number;
    free_slots: number;
    waitlist_active: number;
    waitlist_fillable: number;
  };
  days: PlanDay[];
  specialties: PlanSpecialty[];
  assumptions: string[];
  warnings: string[];
  limitations: string[];
}

const SHIFT_MINUTES = 480;
const TIGHT_UTILIZATION = 0.85;

const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

export async function getShiftPlan(filters: Filters, ctxIn?: ClinicContext): Promise<ShiftPlan> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();

  // Один вызов прогноза с разбивкой по специальностям: дни от разбивки не зависят,
  // а таблица «где не хватает смен» получает корректные ключи специальностей.
  const forecast = await getForecast(filters, ctx, 'specialty');

  /* --------------------------------------------------- историческая длительность --- */
  const durationRows = await db.query<Record<string, any>>(
    `SELECT specialty, avg(duration_minutes)::float AS avg_minutes, count(*)::int AS visits
       FROM appointments
      WHERE scheduled_start_at < $1
        AND status IN ('attended', 'no_show')
        AND ($2::text IS NULL OR branch_id = $2)
        AND ($3::text IS NULL OR specialty = $3)
      GROUP BY specialty`,
    [new Date(ctx.demoNowMs).toISOString(), filters.branch, filters.specialty],
  );

  const durationBySpecialty = new Map<string, { minutes: number; visits: number }>();
  let durationWeighted = 0;
  let durationVisits = 0;
  for (const row of durationRows) {
    const minutes = Number(row.avg_minutes ?? 0);
    const visits = Number(row.visits ?? 0);
    if (minutes > 0 && visits > 0) {
      durationBySpecialty.set(String(row.specialty), { minutes, visits });
      durationWeighted += minutes * visits;
      durationVisits += visits;
    }
  }
  const avgDuration = durationVisits > 0 ? durationWeighted / durationVisits : 30;

  /* ----------------------------------------------------------------- дни плана --- */
  const days: PlanDay[] = forecast.forecast.map((point) => {
    const demandMinutes = point.yhat * avgDuration;
    const gapMinutes = demandMinutes - point.available_minutes;
    const utilization =
      point.available_minutes > 0
        ? (point.booked_minutes + point.yhat * avgDuration * 0.35) / point.available_minutes
        : null;
    const shiftsNeeded = gapMinutes > 0 ? Math.ceil(gapMinutes / SHIFT_MINUTES) : 0;
    const slotGap = Math.max(0, Math.round(point.yhat) - point.free_slots);
    // Дефицит — это не только минуты врачей, но и *слоты*: если свободных окон меньше прогноза,
    // часть спроса физически некуда записать, даже когда в графике есть запас часов.
    const status: PlanDay['status'] =
      slotGap > 0 || gapMinutes > 0
        ? 'deficit'
        : utilization !== null && utilization >= TIGHT_UTILIZATION
          ? 'tight'
          : 'ok';
    return {
      date: point.date,
      weekday: point.weekday ?? isoWeekday(point.date),
      visits: round(point.yhat, 0),
      visits_baseline: round(point.baseline, 0),
      demand_minutes: Math.round(demandMinutes),
      available_minutes: point.available_minutes,
      booked_minutes: point.booked_minutes,
      free_slots: point.free_slots,
      utilization: utilization === null ? null : round(utilization, 3),
      gap_minutes: Math.round(gapMinutes),
      shifts_needed: shiftsNeeded,
      slot_gap: slotGap,
      slots_needed: slotGap,
      status,
    };
  });

  /* -------------------------------------------------------- мощности по специальностям --- */
  const specialtyCapacity = await db.query<Record<string, any>>(
    `SELECT d.specialty, COALESCE(sum(s.capacity_minutes), 0)::int AS minutes
       FROM shifts s JOIN doctors d ON d.doctor_id = s.doctor_id
      WHERE s.starts_at >= $1 AND s.starts_at < $2
        AND ($3::text IS NULL OR s.branch_id = $3)
        AND ($4::text IS NULL OR d.specialty = $4)
      GROUP BY d.specialty`,
    [
      new Date(`${forecast.meta.anchor_date}T00:00:00+05:00`).toISOString(),
      new Date(`${addDays(forecast.meta.anchor_date, 8)}T00:00:00+05:00`).toISOString(),
      filters.branch,
      filters.specialty,
    ],
  );
  const capacityBySpecialty = new Map<string, number>();
  for (const row of specialtyCapacity) capacityBySpecialty.set(String(row.specialty), Number(row.minutes ?? 0));

  const specialtyRows = forecast.breakdown.map((entry) => {
    const duration = durationBySpecialty.get(entry.key)?.minutes ?? avgDuration;
    const demandMinutes = entry.forecast_total * duration;
    const capacityMinutes = capacityBySpecialty.get(entry.key) ?? 0;
    const gapMinutes = demandMinutes - capacityMinutes;
    return {
      specialty: entry.key,
      specialty_name: entry.label || SPECIALTY_LABELS[entry.key]?.ru || entry.key,
      visits: round(entry.forecast_total, 0),
      avg_duration_minutes: round(duration, 1),
      demand_minutes: Math.round(demandMinutes),
      capacity_minutes: Math.round(capacityMinutes),
      gap_minutes: Math.round(gapMinutes),
      shifts_needed: gapMinutes > 0 ? Math.ceil(gapMinutes / SHIFT_MINUTES) : 0,
    };
  });
  specialtyRows.sort((a, b) => b.gap_minutes - a.gap_minutes);

  /* ------------------------------------------------------------------ лист ожидания --- */
  const waitlistRows = await db.query<Record<string, any>>(
    `SELECT count(*)::int AS active
       FROM waitlist
      WHERE status = 'active'
        AND ($1::text IS NULL OR branch_id = $1)
        AND ($2::text IS NULL OR specialty = $2)`,
    [filters.branch, filters.specialty],
  );
  const waitlistActive = Number(waitlistRows[0]?.active ?? 0);

  const demandVisits = days.reduce((sum, day) => sum + day.visits, 0);
  const demandMinutes = days.reduce((sum, day) => sum + day.demand_minutes, 0);
  const capacityMinutes = days.reduce((sum, day) => sum + day.available_minutes, 0);
  const bookedMinutes = days.reduce((sum, day) => sum + day.booked_minutes, 0);
  const freeSlots = days.reduce((sum, day) => sum + day.free_slots, 0);
  const gapMinutes = demandMinutes - capacityMinutes;
  const extraShifts = days.reduce((sum, day) => sum + day.shifts_needed, 0);
  const slotGapTotal = days.reduce((sum, day) => sum + day.slot_gap, 0);

  const warnings = [...forecast.warnings];
  if (!ctx.mlEnabled) {
    warnings.push('ML отключена: прогноз спроса рассчитан прозрачным сезонным baseline, а не моделью.');
  }
  if (gapMinutes > 0) {
    warnings.push(
      `Спрос превышает мощность на ${Math.round(gapMinutes)} минут: нужно ${extraShifts} доп. смен или перенос части визитов.`,
    );
  }
  if (slotGapTotal > 0) {
    warnings.push(
      `Свободных слотов не хватает на ${slotGapTotal} прогнозных визитов: часы врачей есть, но окна не открыты под запись.`,
    );
  }

  return {
    meta: {
      from: days[0]?.date ?? addDays(ctx.anchorDate, 1),
      to: days[days.length - 1]?.date ?? addDays(ctx.anchorDate, 7),
      days: days.length,
      demo_now: ctx.demoNow,
      ml_enabled: ctx.mlEnabled,
      forecast_method: forecast.meta.method_label,
      degraded: forecast.meta.degraded,
      shift_minutes: SHIFT_MINUTES,
      avg_duration_minutes: round(avgDuration, 1),
      generated_at: new Date().toISOString(),
    },
    summary: {
      demand_visits: round(demandVisits, 0),
      demand_minutes: Math.round(demandMinutes),
      capacity_minutes: capacityMinutes,
      booked_minutes: bookedMinutes,
      gap_minutes: Math.round(gapMinutes),
      coverage_pct: demandMinutes > 0 ? round(capacityMinutes / demandMinutes, 3) : 0,
      deficit_days: days.filter((day) => day.status === 'deficit').length,
      tight_days: days.filter((day) => day.status === 'tight').length,
      extra_shifts: extraShifts,
      extra_minutes: extraShifts * SHIFT_MINUTES,
      slot_gap: slotGapTotal,
      slots_needed: slotGapTotal,
      slot_deficit_days: days.filter((day) => day.slot_gap > 0).length,
      free_slots: freeSlots,
      waitlist_active: waitlistActive,
      waitlist_fillable: Math.min(waitlistActive, freeSlots),
    },
    days,
    specialties: specialtyRows,
    assumptions: [
      `Средняя длительность визита — ${round(avgDuration, 1)} мин (история 90 дней, взвешено по числу визитов).`,
      `Одна дополнительная смена = ${SHIFT_MINUTES} мин (8 часов) приёма одного врача.`,
      'Спрос по специальностям распределён пропорционально прогнозу; переток пациентов между специальностями не моделируется.',
      'Дефицит считается по двум осям: минуты врачей (нужны смены) и свободные слоты (нужно открыть окна под запись).',
      'Статус «дефицит» означает, что прогнозный спрос некуда поставить целиком — это сигнал планировать мощность, а не отказывать пациентам.',
    ],
    warnings,
    limitations: [
      'План — рекомендация по мощности, а не расписание: смены подтверждает человек.',
      'Праздники, отпуска и аварийные простои не моделируются отдельно — они видны в фактических данных.',
      ...forecast.limitations.slice(0, 2),
    ],
  };
}
