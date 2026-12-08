/**
 * Operations dashboard: KPI aggregation, capacity picture, alerts and the executive brief.
 *
 * Every metric is computed from SQL aggregates over the selected period and branch/specialty
 * filters; risk figures are produced by the deployed no-show model for the *upcoming* window.
 */

import { appointmentToRiskInput, predictRisk } from './risk';
import { getClinicContext, type ClinicContext } from './context';
import type { Filters } from './filters';
import { formatMinutes } from '../lib/time';
import { makeKpi, safeRatio, type Kpi } from './kpis';
import { clinicDay } from './sql';
import { ensureReady, getDb } from '../lib/db';
import { addDays, dayStartMs } from '../lib/time';

export interface AggregateRow {
  grp: string;
  total: number;
  attended: number;
  no_show: number;
  cancelled: number;
  scheduled: number;
  booked_minutes: number;
  attended_minutes: number;
  patients: number;
  new_patients: number;
  with_reminder: number;
  confirmed: number;
}

export interface DayPoint {
  date: string;
  booked: number;
  attended: number;
  no_show: number;
  cancelled: number;
  scheduled: number;
  available_minutes: number;
  booked_minutes: number;
  utilization: number | null;
  free_slot_minutes: number;
}

export interface UpcomingDay {
  date: string;
  available_minutes: number;
  booked_minutes: number;
  utilization: number | null;
  free_slot_minutes: number;
  free_slot_count: number;
  high_risk: number;
  medium_risk: number;
  unconfirmed: number;
  appointments: number;
  status: 'ok' | 'tight' | 'overload' | 'underload';
}

export interface Alert {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  description: string;
  metric?: string;
  href?: string;
  action_label?: string;
}

export interface BriefItem {
  id: string;
  priority: 'high' | 'medium' | 'low';
  headline: string;
  detail: string;
  metric: string;
  href: string;
}

export interface DashboardResponse {
  meta: {
    demo_now: string;
    anchor_date: string;
    dataset_version: string;
    published_at: string;
    ml_enabled: boolean;
    slots_horizon: { from: string; to: string };
  };
  filters: {
    branch: string | null;
    specialty: string | null;
    from: string;
    to: string;
    period_label: string;
    previous: { from: string; to: string };
    days: number;
  };
  kpis: Kpi[];
  daily: DayPoint[];
  branches: Array<AggregateRow & { available_minutes: number; utilization: number | null; no_show_rate: number | null }>;
  specialties: Array<AggregateRow & { available_minutes: number; utilization: number | null; no_show_rate: number | null }>;
  channels: Array<{ channel: string; count: number; share: number }>;
  risk_overview: {
    scanned: number;
    high: number;
    medium: number;
    low: number;
    high_risk_minutes: number;
    potential_recoverable_minutes: number;
    unconfirmed_share: number | null;
    model_available: boolean;
  };
  upcoming: UpcomingDay[];
  free_slots: {
    count: number;
    minutes: number;
    horizon_days: number;
    earliest: string | null;
  };
  waitlist: { active: number; max_wait_days: number; aging: number };
  recommendations: { total: number; pending: number; accepted: number; rejected: number };
  alerts: Alert[];
  brief: BriefItem[];
  warnings: string[];
}

const asNumber = (value: unknown): number => Number(value ?? 0);

async function aggregateAppointments(
  filters: Filters,
  groupBy: 'branch' | 'specialty' | 'day' | null,
  extraParams: { fromMs: number; toMs: number },
): Promise<AggregateRow[]> {
  await ensureReady();
  const db = await getDb();
  const groupExpr =
    groupBy === 'branch'
      ? 'a.branch_id'
      : groupBy === 'specialty'
        ? 'a.specialty'
        : groupBy === 'day'
          ? clinicDay('a.scheduled_start_at')
          : "'all'";

  const sql = `
    SELECT ${groupExpr} AS grp,
      count(*)::int AS total,
      count(*) FILTER (WHERE a.status = 'attended')::int AS attended,
      count(*) FILTER (WHERE a.status = 'no_show')::int AS no_show,
      count(*) FILTER (WHERE a.status = 'cancelled')::int AS cancelled,
      count(*) FILTER (WHERE a.status = 'scheduled')::int AS scheduled,
      COALESCE(sum(a.duration_minutes) FILTER (WHERE a.status IN ('attended','no_show','scheduled')), 0)::int AS booked_minutes,
      COALESCE(sum(a.duration_minutes) FILTER (WHERE a.status = 'attended'), 0)::int AS attended_minutes,
      count(DISTINCT a.patient_ref)::int AS patients,
      count(*) FILTER (WHERE a.is_new_patient)::int AS new_patients,
      count(*) FILTER (WHERE a.reminder_sent)::int AS with_reminder,
      count(*) FILTER (WHERE a.confirmation_status = 'confirmed')::int AS confirmed
    FROM appointments a
    WHERE a.scheduled_start_at >= $1 AND a.scheduled_start_at < $2
      AND ($3::text IS NULL OR a.branch_id = $3)
      AND ($4::text IS NULL OR a.specialty = $4)
    ${groupBy ? 'GROUP BY 1 ORDER BY 1' : ''}`;

  const rows = await db.query<Record<string, unknown>>(sql, [
    new Date(extraParams.fromMs).toISOString(),
    new Date(extraParams.toMs).toISOString(),
    filters.branch,
    filters.specialty,
  ]);

  return rows.map((row) => ({
    grp: String(row.grp ?? 'all'),
    total: asNumber(row.total),
    attended: asNumber(row.attended),
    no_show: asNumber(row.no_show),
    cancelled: asNumber(row.cancelled),
    scheduled: asNumber(row.scheduled),
    booked_minutes: asNumber(row.booked_minutes),
    attended_minutes: asNumber(row.attended_minutes),
    patients: asNumber(row.patients),
    new_patients: asNumber(row.new_patients),
    with_reminder: asNumber(row.with_reminder),
    confirmed: asNumber(row.confirmed),
  }));
}

async function availableMinutes(
  filters: Filters,
  groupBy: 'branch' | 'specialty' | 'day' | null,
  range: { fromMs: number; toMs: number },
): Promise<Array<{ grp: string; minutes: number }>> {
  await ensureReady();
  const db = await getDb();
  const groupExpr =
    groupBy === 'branch'
      ? 's.branch_id'
      : groupBy === 'specialty'
        ? 'd.specialty'
        : groupBy === 'day'
          ? clinicDay('s.starts_at')
          : "'all'";

  const sql = `
    SELECT ${groupExpr} AS grp, COALESCE(sum(s.capacity_minutes), 0)::int AS minutes
    FROM shifts s
    JOIN doctors d ON d.doctor_id = s.doctor_id
    WHERE s.starts_at >= $1 AND s.starts_at < $2
      AND ($3::text IS NULL OR s.branch_id = $3)
      AND ($4::text IS NULL OR d.specialty = $4)
    ${groupBy ? 'GROUP BY 1 ORDER BY 1' : ''}`;

  const rows = await db.query<Record<string, unknown>>(sql, [
    new Date(range.fromMs).toISOString(),
    new Date(range.toMs).toISOString(),
    filters.branch,
    filters.specialty,
  ]);
  return rows.map((row) => ({ grp: String(row.grp ?? 'all'), minutes: asNumber(row.minutes) }));
}

export async function getDashboard(filters: Filters, ctxIn?: ClinicContext): Promise<DashboardResponse> {
  const ctx = ctxIn ?? (await getClinicContext());
  const warnings = [...filters.warnings];
  const previousTo = filters.fromMs;
  const previousFrom = filters.fromMs - filters.days * 86_400_000;

  const [current, previous, currentAvailable, previousAvailable] = await Promise.all([
    aggregateAppointments(filters, null, { fromMs: filters.fromMs, toMs: filters.toMs }),
    aggregateAppointments(filters, null, { fromMs: previousFrom, toMs: previousTo }),
    availableMinutes(filters, null, { fromMs: filters.fromMs, toMs: filters.toMs }),
    availableMinutes(filters, null, { fromMs: previousFrom, toMs: previousTo }),
  ]);

  const [byBranch, bySpecialty, byDay, branchMinutes, specialtyMinutes, dayMinutes] = await Promise.all([
    aggregateAppointments(filters, 'branch', { fromMs: filters.fromMs, toMs: filters.toMs }),
    aggregateAppointments(filters, 'specialty', { fromMs: filters.fromMs, toMs: filters.toMs }),
    aggregateAppointments(filters, 'day', { fromMs: filters.fromMs, toMs: filters.toMs }),
    availableMinutes(filters, 'branch', { fromMs: filters.fromMs, toMs: filters.toMs }),
    availableMinutes(filters, 'specialty', { fromMs: filters.fromMs, toMs: filters.toMs }),
    availableMinutes(filters, 'day', { fromMs: filters.fromMs, toMs: filters.toMs }),
  ]);

  const total = current[0] ?? emptyAggregate();
  const prev = previous[0] ?? emptyAggregate();
  const available = currentAvailable[0]?.minutes ?? 0;
  const prevAvailable = previousAvailable[0]?.minutes ?? 0;

  const db = await getDb();
  const horizonFrom = ctx.demoNowMs;
  const horizonTo = dayStartMs(addDays(ctx.anchorDate, 8));

  const slotRows = await db.query<Record<string, unknown>>(
    `SELECT count(*) FILTER (WHERE status = 'free')::int AS free_count,
            COALESCE(sum(duration_minutes) FILTER (WHERE status = 'free'), 0)::int AS free_minutes,
            count(*) FILTER (WHERE status = 'booked')::int AS booked_count,
            count(*) FILTER (WHERE status = 'blocked')::int AS blocked_count,
            min(start_at) FILTER (WHERE status = 'free') AS earliest
     FROM slots
     WHERE start_at >= $1 AND start_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
       AND ($4::text IS NULL OR specialty = $4)`,
    [new Date(horizonFrom).toISOString(), new Date(horizonTo).toISOString(), filters.branch, filters.specialty],
  );
  const slots = slotRows[0] ?? {};

  const [recRows, waitlistRows, channelRows] = await Promise.all([
    db.query<Record<string, unknown>>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'accepted')::int AS accepted,
              count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
              count(*) FILTER (WHERE status = 'pending')::int AS pending
       FROM recommendations`,
    ),
    db.query<Record<string, unknown>>(
      `SELECT count(*) FILTER (WHERE status = 'active')::int AS active,
              COALESCE(max(extract(day from ($1::timestamptz - created_at))), 0)::int AS max_wait_days,
              count(*) FILTER (WHERE status = 'active' AND created_at < $2::timestamptz)::int AS aging
       FROM waitlist`,
      [new Date(ctx.demoNowMs).toISOString(), new Date(ctx.demoNowMs - 14 * 86_400_000).toISOString()],
    ),
    db.query<Record<string, unknown>>(
      `SELECT booking_channel AS channel, count(*)::int AS count
       FROM appointments
       WHERE scheduled_start_at >= $1 AND scheduled_start_at < $2
         AND ($3::text IS NULL OR branch_id = $3)
         AND ($4::text IS NULL OR specialty = $4)
       GROUP BY 1 ORDER BY 2 DESC`,
      [new Date(filters.fromMs).toISOString(), new Date(filters.toMs).toISOString(), filters.branch, filters.specialty],
    ),
  ]);

  // Room windows: a room is "open" from its first shift start to its last shift end per day.
  const [roomRows, recoveredRows, unmetRows] = await Promise.all([
    db.query<Record<string, unknown>>(
      `WITH win AS (
         SELECT s.room_id, s.day, min(s.starts_at) AS st, max(s.ends_at) AS en
         FROM shifts s JOIN doctors d ON d.doctor_id = s.doctor_id
         WHERE s.starts_at >= $1 AND s.starts_at < $2
           AND ($3::text IS NULL OR s.branch_id = $3)
           AND ($4::text IS NULL OR d.specialty = $4)
         GROUP BY s.room_id, s.day)
       SELECT COALESCE(sum(extract(epoch FROM en - st) / 60), 0)::int AS open_minutes,
              count(DISTINCT room_id)::int AS rooms
       FROM win`,
      [new Date(filters.fromMs).toISOString(), new Date(filters.toMs).toISOString(), filters.branch, filters.specialty],
    ),
    db.query<Record<string, unknown>>(
      `SELECT count(*)::int AS recovered, COALESCE(sum(a.duration_minutes), 0)::int AS minutes
       FROM appointments a
       WHERE a.created_by = 'recommendation'
         AND ($1::text IS NULL OR a.branch_id = $1)
         AND ($2::text IS NULL OR a.specialty = $2)`,
      [filters.branch, filters.specialty],
    ),
    db
      .query<Record<string, unknown>>(
        `SELECT count(*) FILTER (WHERE status = 'open')::int AS open,
                COALESCE(sum(required_duration_minutes) FILTER (WHERE status = 'open'), 0)::int AS minutes
         FROM unmet_demand
         WHERE ($1::text IS NULL OR branch_id = $1 OR branch_id IS NULL)
           AND ($2::text IS NULL OR specialty = $2)`,
        [filters.branch, filters.specialty],
      )
      .catch(() => [] as Record<string, unknown>[]),
  ]);
  const roomOpenMinutes = asNumber(roomRows[0]?.open_minutes);

  const channelTotal = channelRows.reduce((sum, row) => sum + asNumber(row.count), 0);
  const channels = channelRows.map((row) => ({
    channel: String(row.channel),
    count: asNumber(row.count),
    share: channelTotal > 0 ? asNumber(row.count) / channelTotal : 0,
  }));

  /* ------------------------------------------------------------- daily series ----- */
  const dayMap = new Map<string, AggregateRow>();
  for (const row of byDay) dayMap.set(row.grp, row);
  const minutesByDay = new Map(dayMinutes.map((row) => [row.grp, row.minutes]));

  const daily: DayPoint[] = [];
  for (let offset = 0; offset < filters.days; offset += 1) {
    const date = addDays(filters.from, offset);
    const row = dayMap.get(date) ?? { ...emptyAggregate(), grp: date };
    const avail = minutesByDay.get(date) ?? 0;
    const booked = safeRatio(row.booked_minutes, avail);
    daily.push({
      date,
      booked: row.total,
      attended: row.attended,
      no_show: row.no_show,
      cancelled: row.cancelled,
      scheduled: row.scheduled,
      available_minutes: avail,
      booked_minutes: row.booked_minutes,
      utilization: booked,
      free_slot_minutes: Math.max(0, avail - row.booked_minutes),
    });
  }

  /* --------------------------------------------------------- upcoming horizon ---- */
  const riskRows = await db.query<Record<string, unknown>>(
    `SELECT * FROM appointments
     WHERE status = 'scheduled' AND scheduled_start_at >= $1 AND scheduled_start_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
       AND ($4::text IS NULL OR specialty = $4)
     ORDER BY scheduled_start_at
     LIMIT 4000`,
    [new Date(ctx.demoNowMs).toISOString(), new Date(horizonTo).toISOString(), filters.branch, filters.specialty],
  );

  let high = 0;
  let medium = 0;
  let low = 0;
  let highMinutes = 0;
  let unconfirmed = 0;
  let scored = 0;
  const riskByDay = new Map<string, { high: number; medium: number; unconfirmed: number }>();

  for (const row of riskRows) {
    if (!ctx.mlEnabled) break;
    const prediction = predictRisk(appointmentToRiskInput(row));
    if (!prediction) break;
    scored += 1;
    const day = clinicDayOf(row.scheduled_start_at);
    const bucket = riskByDay.get(day) ?? { high: 0, medium: 0, unconfirmed: 0 };
    if (prediction.level === 'high') {
      high += 1;
      highMinutes += asNumber(row.duration_minutes);
      bucket.high += 1;
    } else if (prediction.level === 'medium') {
      medium += 1;
      bucket.medium += 1;
    } else {
      low += 1;
    }
    if (String(row.confirmation_status) !== 'confirmed') {
      unconfirmed += 1;
      bucket.unconfirmed += 1;
    }
    riskByDay.set(day, bucket);
  }

  const modelAvailable = ctx.mlEnabled && scored > 0;

  const upcomingAvail = await availableMinutes(filters, 'day', { fromMs: ctx.demoNowMs, toMs: horizonTo });
  const upcomingBooked = await aggregateAppointments(filters, 'day', { fromMs: ctx.demoNowMs, toMs: horizonTo });
  const upcomingFree = await db.query<Record<string, unknown>>(
    `SELECT ${clinicDay('start_at')} AS day,
            count(*) FILTER (WHERE status = 'free')::int AS free_count,
            COALESCE(sum(duration_minutes) FILTER (WHERE status = 'free'), 0)::int AS free_minutes
     FROM slots
     WHERE start_at >= $1 AND start_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
       AND ($4::text IS NULL OR specialty = $4)
     GROUP BY 1 ORDER BY 1`,
    [new Date(ctx.demoNowMs).toISOString(), new Date(horizonTo).toISOString(), filters.branch, filters.specialty],
  );

  const upcomingAvailMap = new Map(upcomingAvail.map((row) => [row.grp, row.minutes]));
  const upcomingBookedMap = new Map(upcomingBooked.map((row) => [row.grp, row]));
  const upcomingFreeMap = new Map(upcomingFree.map((row) => [String(row.day), row]));

  const upcoming: UpcomingDay[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const date = addDays(ctx.anchorDate, offset + 1);
    const avail = upcomingAvailMap.get(date) ?? 0;
    const bookedRow = upcomingBookedMap.get(date) ?? { ...emptyAggregate(), grp: date };
    const freeRow = upcomingFreeMap.get(date);
    const util = safeRatio(bookedRow.booked_minutes, avail);
    const riskBucket = riskByDay.get(date) ?? { high: 0, medium: 0, unconfirmed: 0 };
    upcoming.push({
      date,
      available_minutes: avail,
      booked_minutes: bookedRow.booked_minutes,
      utilization: util,
      free_slot_minutes: asNumber(freeRow?.free_minutes),
      free_slot_count: asNumber(freeRow?.free_count),
      high_risk: riskBucket.high,
      medium_risk: riskBucket.medium,
      unconfirmed: riskBucket.unconfirmed,
      appointments: bookedRow.total,
      status:
        util === null
          ? 'ok'
          : util >= 0.9
            ? 'overload'
            : util >= 0.8
              ? 'tight'
              : util < 0.55
                ? 'underload'
                : 'ok',
    });
  }

  /* --------------------------------------------------------------------- KPIs ----- */
  const noShowRate = safeRatio(total.no_show, total.attended + total.no_show);
  const prevNoShowRate = safeRatio(prev.no_show, prev.attended + prev.no_show);
  const cancellationRate = safeRatio(total.cancelled, total.total);
  const prevCancellationRate = safeRatio(prev.cancelled, prev.total);
  const doctorUtilization = safeRatio(total.booked_minutes, available);
  const prevDoctorUtilization = safeRatio(prev.booked_minutes, prevAvailable);
  const slotFillRate = safeRatio(asNumber(slots.booked_count), asNumber(slots.booked_count) + asNumber(slots.free_count));
  const conversionRate = safeRatio(
    asNumber(recRows[0]?.accepted),
    asNumber(recRows[0]?.accepted) + asNumber(recRows[0]?.rejected),
  );
  const confirmedShare = safeRatio(total.confirmed, total.total);

  const kpis: Kpi[] = [
    makeKpi({
      key: 'appointments',
      label: 'Записи за период',
      value: total.total,
      unit: 'count',
      numerator: total.total,
      denominator: null,
      numerator_label: 'Все записи в периоде',
      denominator_label: '—',
      formula: 'COUNT(appointments) за выбранный период',
      hint: 'Все записи, время приёма которых попадает в выбранный период.',
      period: { from: filters.from, to: filters.to },
      previous: prev.total,
    }),
    makeKpi({
      key: 'no_show_rate',
      label: 'Доля неявок (no-show)',
      value: noShowRate,
      unit: 'percent',
      numerator: total.no_show,
      denominator: total.attended + total.no_show,
      numerator_label: 'Неявки',
      denominator_label: 'Записи с известным исходом (пришёл + неявка)',
      formula: 'no_show ÷ (attended + no_show) × 100%',
      hint: 'Отмены в знаменатель не включены — это отдельный процесс.',
      period: { from: filters.from, to: filters.to },
      previous: prevNoShowRate,
      higher_is_better: false,
      thresholds: { good: 0.12, warn: 0.2, higher_is_good: false },
    }),
    makeKpi({
      key: 'cancellation_rate',
      label: 'Доля отмен',
      value: cancellationRate,
      unit: 'percent',
      numerator: total.cancelled,
      denominator: total.total,
      numerator_label: 'Отмены',
      denominator_label: 'Все записи',
      formula: 'cancelled ÷ все записи × 100%',
      hint: 'Поздние отмены освобождают слот, который можно перераспределить.',
      period: { from: filters.from, to: filters.to },
      previous: prevCancellationRate,
      higher_is_better: false,
      thresholds: { good: 0.06, warn: 0.1, higher_is_good: false },
    }),
    makeKpi({
      key: 'doctor_utilization',
      label: 'Плановая загрузка врачей',
      value: doctorUtilization,
      unit: 'percent',
      numerator: total.booked_minutes,
      denominator: available,
      numerator_label: 'Занятые минуты приёмов',
      denominator_label: 'Доступные минуты смен',
      formula: 'занятые минуты ÷ доступные минуты смен × 100%',
      hint: 'Считается по фактическим сменам врачей за период.',
      period: { from: filters.from, to: filters.to },
      previous: prevDoctorUtilization,
      higher_is_better: true,
      thresholds: { good: 0.75, warn: 0.6, higher_is_good: true },
    }),
    makeKpi({
      key: 'completed',
      label: 'Состоявшиеся визиты',
      value: total.attended,
      unit: 'count',
      numerator: total.attended,
      denominator: null,
      numerator_label: 'Записи со статусом «пришёл»',
      denominator_label: '—',
      formula: 'COUNT(appointments WHERE status = attended)',
      hint: 'Факт: только визиты с зафиксированным исходом «пришёл».',
      period: { from: filters.from, to: filters.to },
      previous: prev.attended,
      higher_is_better: true,
    }),
    makeKpi({
      key: 'actual_utilization',
      label: 'Фактическая загрузка врачей',
      value: safeRatio(total.attended_minutes, available),
      unit: 'percent',
      numerator: total.attended_minutes,
      denominator: available,
      numerator_label: 'Минуты состоявшихся приёмов',
      denominator_label: 'Доступные минуты смен',
      formula: 'минуты attended ÷ минуты смен × 100%',
      hint: 'В отличие от плановой загрузки, неявки и будущие записи не учитываются — только то, что реально произошло.',
      period: { from: filters.from, to: filters.to },
      previous: safeRatio(prev.attended_minutes, prevAvailable),
      higher_is_better: true,
      thresholds: { good: 0.65, warn: 0.5, higher_is_good: true },
    }),
    makeKpi({
      key: 'room_utilization',
      label: 'Загрузка кабинетов',
      value: safeRatio(total.booked_minutes, roomOpenMinutes),
      unit: 'percent',
      numerator: total.booked_minutes,
      denominator: roomOpenMinutes,
      numerator_label: 'Минуты приёмов в кабинетах',
      denominator_label: 'Минуты работы кабинетов (от первой до последней смены дня)',
      formula: 'занятые минуты ÷ окно работы кабинетов × 100%',
      hint: `Кабинетов в срезе: ${asNumber(roomRows[0]?.rooms)}. Окно кабинета считается по фактическим сменам, а не по вывеске.`,
      period: { from: filters.from, to: filters.to },
      higher_is_better: true,
      thresholds: { good: 0.7, warn: 0.5, higher_is_good: true },
    }),
    makeKpi({
      key: 'slot_fill_rate',
      label: 'Заполняемость слотов (7 дней)',
      value: slotFillRate,
      unit: 'percent',
      numerator: asNumber(slots.booked_count),
      denominator: asNumber(slots.booked_count) + asNumber(slots.free_count),
      numerator_label: 'Занятые слоты',
      denominator_label: 'Опубликованные слоты (занятые + свободные)',
      formula: 'занятые слоты ÷ опубликованные слоты × 100%',
      hint: 'Горизонт: следующие 7 дней. Заблокированные слоты не учитываются.',
      period: { from: ctx.anchorDate, to: addDays(ctx.anchorDate, 7) },
      higher_is_better: true,
      thresholds: { good: 0.85, warn: 0.7, higher_is_good: true },
    }),
    makeKpi({
      key: 'waitlist_conversion',
      label: 'Конверсия листа ожидания',
      value: conversionRate,
      unit: 'percent',
      numerator: asNumber(recRows[0]?.accepted),
      denominator: asNumber(recRows[0]?.accepted) + asNumber(recRows[0]?.rejected),
      numerator_label: 'Подтверждённые рекомендации',
      denominator_label: 'Все решения по рекомендациям',
      formula: 'подтверждённые ÷ (подтверждённые + отклонённые) × 100%',
      hint: 'Показывает, насколько предложения системы принимаются координаторами.',
      period: { from: ctx.anchorDate, to: addDays(ctx.anchorDate, 7) },
      previous: null,
      higher_is_better: true,
      thresholds: { good: 0.5, warn: 0.25, higher_is_good: true },
    }),
    makeKpi({
      key: 'recovered_slots',
      label: 'Восстановленные слоты',
      value: asNumber(recoveredRows[0]?.recovered),
      unit: 'count',
      numerator: asNumber(recoveredRows[0]?.recovered),
      denominator: null,
      numerator_label: `Записи, созданные после подтверждения рекомендаций (${formatMinutes(asNumber(recoveredRows[0]?.minutes))})`,
      denominator_label: '—',
      formula: "COUNT(appointments WHERE created_by = 'recommendation')",
      hint: 'Свободные или освобождённые после подтверждённой отмены слоты, занятые пациентами из листа ожидания с подтверждением сотрудника.',
      period: { from: ctx.anchorDate, to: addDays(ctx.anchorDate, 7) },
      higher_is_better: true,
    }),
    makeKpi({
      key: 'unmet_demand',
      label: 'Неудовлетворённый спрос',
      value: asNumber(unmetRows[0]?.open),
      unit: 'count',
      numerator: asNumber(unmetRows[0]?.open),
      denominator: null,
      numerator_label: `Открытые обращения без подходящего времени (${formatMinutes(asNumber(unmetRows[0]?.minutes))})`,
      denominator_label: '—',
      formula: "COUNT(unmet_demand WHERE status = 'open')",
      hint: 'Только зарегистрированные обращения — нижняя граница спроса, а не полный рыночный спрос.',
      period: { from: ctx.anchorDate, to: addDays(ctx.anchorDate, 7) },
      higher_is_better: false,
    }),
  ];

  /* ------------------------------------------------------------------- alerts ----- */
  const alerts: Alert[] = [];
  const overload = upcoming.filter((day) => day.status === 'overload');
  if (overload.length > 0) {
    alerts.push({
      id: 'overload',
      severity: 'critical',
      title: `Риск перегрузки: ${overload.length} дн.`,
      description: `Дни с загрузкой ≥ 90%: ${overload.map((day) => day.date).join(', ')}. Стоит перераспределить слоты или открыть дополнительные смены.`,
      metric: `${Math.round((overload[0].utilization ?? 0) * 100)}%`,
      href: '/capacity',
      action_label: 'Открыть мощность',
    });
  }
  const underload = upcoming.filter((day) => day.status === 'underload' && day.free_slot_minutes > 180);
  if (underload.length > 0) {
    alerts.push({
      id: 'underload',
      severity: 'warning',
      title: `Недоиспользованная мощность: ${underload.length} дн.`,
      description: `Свободно ${formatMinutes(underload.reduce((sum, day) => sum + day.free_slot_minutes, 0))} на ${underload.map((day) => day.date).slice(0, 3).join(', ')}. Лист ожидания может закрыть часть окон.`,
      metric: formatMinutes(underload.reduce((sum, day) => sum + day.free_slot_minutes, 0)),
      href: '/recommendations',
      action_label: 'Подобрать кандидатов',
    });
  }
  // Ссылка «Открыть записи» должна показывать весь горизонт, а не период по умолчанию:
  // иначе счётчик в брифе (все будущие записи) не совпадёт с числом строк в реестре.
  const futureHref = `/appointments?risk=high&scope=upcoming&from=${ctx.anchorDate}&to=${addDays(ctx.anchorDate, 7)}`;
  if (modelAvailable && high > 0) {
    alerts.push({
      id: 'high_risk',
      severity: 'warning',
      title: `Высокий риск неявки: ${high} записей`,
      description: `Суммарно ${formatMinutes(highMinutes)} слотов под риском. Рекомендуется обзвон и подтверждение за 48 часов.`,
      metric: `${high}`,
      href: futureHref,
      action_label: 'Открыть записи',
    });
  }
  if (!modelAvailable) {
    alerts.push({
      id: 'ml_unavailable',
      severity: 'warning',
      title: 'Прогноз неявок недоступен',
      description:
        'Модель отключена или недоступна: риск записи не рассчитывается. Остальные показатели продолжают работать на фактических данных.',
      href: '/model',
      action_label: 'Статус модели',
    });
  }
  const waitlistAging = asNumber(waitlistRows[0]?.aging);
  if (waitlistAging > 0) {
    alerts.push({
      id: 'waitlist_aging',
      severity: 'info',
      title: `Лист ожидания: ${waitlistAging} заявок ждут более 14 дней`,
      description: 'Проверьте доступные слоты и приоритет по времени ожидания (FIFO).',
      href: '/recommendations',
      action_label: 'Открыть рекомендации',
    });
  }

  /* -------------------------------------------------------------------- brief ----- */
  const brief: BriefItem[] = [];
  const recoverable = Math.round(highMinutes * 0.25);
  if (modelAvailable && high > 0) {
    brief.push({
      id: 'brief-risk',
      priority: 'high',
      headline: `Обзвонить ${high} записей с высоким риском`,
      detail:
        `Суммарно ${formatMinutes(highMinutes)} под риском неявки. При подтверждении ~25% ` +
        `удастся сохранить около ${formatMinutes(recoverable)} врачебного времени.`,
      metric: `${high} записей · ${formatMinutes(highMinutes)}`,
      href: futureHref,
    });
  }
  const freeMinutes = asNumber(slots.free_minutes);
  if (freeMinutes > 0) {
    brief.push({
      id: 'brief-slots',
      priority: 'high',
      headline: `Закрыть ${asNumber(slots.free_count)} свободных слотов (${formatMinutes(freeMinutes)})`,
      detail:
        `На горизонте 7 дней свободно ${formatMinutes(freeMinutes)}. В листе ожидания ` +
        `${asNumber(waitlistRows[0]?.active)} активных заявок — движок рекомендаций подберёт совместимые пары.`,
      metric: `${asNumber(slots.free_count)} слотов`,
      href: '/recommendations',
    });
  }
  const worstDay = [...upcoming].sort((a, b) => (b.utilization ?? 0) - (a.utilization ?? 0))[0];
  if (worstDay) {
    brief.push({
      id: 'brief-capacity',
      priority: 'medium',
      headline: `Пиковая нагрузка ${worstDay.date}: ${Math.round((worstDay.utilization ?? 0) * 100)}%`,
      detail:
        `Запланировано ${formatMinutes(worstDay.booked_minutes)} из ${formatMinutes(worstDay.available_minutes)}. ` +
        `Свободно ${formatMinutes(worstDay.free_slot_minutes)} — окно для срочных записей.`,
      metric: `загрузка ${Math.round((worstDay.utilization ?? 0) * 100)}%`,
      href: '/forecast',
    });
  }
  if (!modelAvailable && brief.length === 0) {
    brief.push({
      id: 'brief-nodata',
      priority: 'low',
      headline: 'Недостаточно данных для сводки',
      detail: 'Измените фильтры периода или филиала, чтобы увидеть рекомендации.',
      metric: '—',
      href: '/',
    });
  }

  return {
    meta: {
      demo_now: ctx.demoNow,
      anchor_date: ctx.anchorDate,
      dataset_version: ctx.datasetVersion,
      published_at: new Date().toISOString(),
      ml_enabled: ctx.mlEnabled,
      slots_horizon: { from: ctx.anchorDate, to: addDays(ctx.anchorDate, 7) },
    },
    filters: {
      branch: filters.branch,
      specialty: filters.specialty,
      from: filters.from,
      to: filters.to,
      period_label: filters.label,
      previous: {
        from: new Date(previousFrom).toISOString().slice(0, 10),
        to: new Date(previousTo - 86_400_000).toISOString().slice(0, 10),
      },
      days: filters.days,
    },
    kpis,
    daily,
    branches: byBranch.map((row) => ({
      ...row,
      available_minutes: branchMinutes.find((item) => item.grp === row.grp)?.minutes ?? 0,
      utilization: safeRatio(row.booked_minutes, branchMinutes.find((item) => item.grp === row.grp)?.minutes ?? 0),
      no_show_rate: safeRatio(row.no_show, row.attended + row.no_show),
    })),
    specialties: bySpecialty.map((row) => ({
      ...row,
      available_minutes: specialtyMinutes.find((item) => item.grp === row.grp)?.minutes ?? 0,
      utilization: safeRatio(row.booked_minutes, specialtyMinutes.find((item) => item.grp === row.grp)?.minutes ?? 0),
      no_show_rate: safeRatio(row.no_show, row.attended + row.no_show),
    })),
    channels,
    risk_overview: {
      scanned: scored,
      high,
      medium,
      low,
      high_risk_minutes: highMinutes,
      potential_recoverable_minutes: recoverable,
      unconfirmed_share: scored > 0 ? unconfirmed / scored : null,
      model_available: modelAvailable,
    },
    upcoming,
    free_slots: {
      count: asNumber(slots.free_count),
      minutes: freeMinutes,
      horizon_days: 7,
      earliest: slots.earliest ? new Date(String(slots.earliest)).toISOString() : null,
    },
    waitlist: {
      active: asNumber(waitlistRows[0]?.active),
      max_wait_days: asNumber(waitlistRows[0]?.max_wait_days),
      aging: waitlistAging,
    },
    recommendations: {
      total: asNumber(recRows[0]?.total),
      pending: asNumber(recRows[0]?.pending),
      accepted: asNumber(recRows[0]?.accepted),
      rejected: asNumber(recRows[0]?.rejected),
    },
    alerts,
    brief,
    warnings,
  };
}

function emptyAggregate(): AggregateRow {
  return {
    grp: 'all',
    total: 0,
    attended: 0,
    no_show: 0,
    cancelled: 0,
    scheduled: 0,
    booked_minutes: 0,
    attended_minutes: 0,
    patients: 0,
    new_patients: 0,
    with_reminder: 0,
    confirmed: 0,
  };
}

function clinicDayOf(value: unknown): string {
  const ms = value instanceof Date ? value.getTime() : Date.parse(String(value));
  const shifted = new Date(ms + 5 * 3_600_000);
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${month}-${day}`;
}
