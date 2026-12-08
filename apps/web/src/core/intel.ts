/**
 * Capacity Intelligence & Operations Assistant.
 *
 *  • Hourly heatmap (weekday × hour) in three clearly separated modes:
 *      actual   — attended minutes over the last 28 days (what really happened);
 *      planned  — booked minutes in the next 7 days (what is on the schedule);
 *      forecast — expected demand minutes in the next 7 days (model forecast spread by the
 *                 historical hour profile).
 *    Load and capacity are both in doctor-minutes, so the ratio is meaningful.
 *  • Anomaly detection: robust z-score (median/MAD) with explicit handling of MAD = 0,
 *    small samples and missing data; every anomaly carries its numeric justification.
 *  • Operations Assistant: a feed of management actions computed from the data above —
 *    no LLM, no invented numbers; each item lists evidence, action, effect and limits.
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import { SPECIALTY_LABELS } from './config';
import { addDays, dayKey, dayStartMs, isoWeekday } from '../lib/time';
import type { Filters } from './filters';
import { getForecast } from './forecast';
import { clinicDay } from './sql';
import { median, relativeChange, robustZ, rollingMean, type RobustScore } from './stats';
import { assignRecommendations, buildConflictIndex, type SlotLike, type WaitlistLike } from './optimizer';
import { getUnmetOverview } from './unmet';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const OFFSET_MS = 5 * HOUR_MS;
export const HEATMAP_HOURS = Array.from({ length: 13 }, (_, index) => 8 + index); // 08:00 … 20:00
export const HEATMAP_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

export type HeatmapMode = 'actual' | 'planned' | 'forecast';
export type LoadLevel = 'closed' | 'underload' | 'normal' | 'high' | 'deficit';

export interface HeatmapCell {
  weekday: number;
  hour: number;
  capacity_minutes: number;
  load_minutes: number;
  utilization: number | null;
  level: LoadLevel;
}

export function levelOf(load: number, capacity: number): LoadLevel {
  if (capacity <= 0) return load > 0 ? 'deficit' : 'closed';
  const ratio = load / capacity;
  if (ratio >= 1) return 'deficit';
  if (ratio >= 0.85) return 'high';
  if (ratio >= 0.55) return 'normal';
  return 'underload';
}

const msOf = (value: Date | string) => (value instanceof Date ? value.getTime() : Date.parse(String(value)));

/** Adds the overlap of [start, end) with each clinic hour into the grid. */
function spread(grid: Map<string, number>, startMs: number, endMs: number) {
  let cursor = startMs;
  while (cursor < endMs) {
    const local = cursor + OFFSET_MS;
    const hourStartLocal = Math.floor(local / HOUR_MS) * HOUR_MS;
    const next = Math.min(endMs, hourStartLocal + HOUR_MS - OFFSET_MS);
    const date = new Date(local);
    const weekday = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
    const key = `${weekday}:${date.getUTCHours()}`;
    grid.set(key, (grid.get(key) ?? 0) + (next - cursor) / 60_000);
    cursor = next;
  }
}

async function capacityGrid(filters: Pick<Filters, 'branch' | 'specialty'>, fromMs: number, toMs: number) {
  const db = await getDb();
  const rows = await db.query<{ starts_at: Date | string; ends_at: Date | string }>(
    `SELECT s.starts_at, s.ends_at FROM shifts s JOIN doctors d ON d.doctor_id = s.doctor_id
     WHERE s.starts_at >= $1 AND s.starts_at < $2 AND s.availability_status = 'available'
       AND ($3::text IS NULL OR s.branch_id = $3) AND ($4::text IS NULL OR d.specialty = $4)`,
    [new Date(fromMs).toISOString(), new Date(toMs).toISOString(), filters.branch, filters.specialty],
  );
  const grid = new Map<string, number>();
  for (const row of rows) spread(grid, msOf(row.starts_at), msOf(row.ends_at));
  return { grid, shifts: rows.length };
}

async function appointmentGrid(
  filters: Pick<Filters, 'branch' | 'specialty'>,
  fromMs: number,
  toMs: number,
  statuses: string[],
) {
  const db = await getDb();
  const rows = await db.query<{ s: Date | string; e: Date | string }>(
    `SELECT scheduled_start_at AS s, scheduled_end_at AS e FROM appointments
     WHERE scheduled_start_at >= $1 AND scheduled_start_at < $2 AND status = ANY($3::text[])
       AND ($4::text IS NULL OR branch_id = $4) AND ($5::text IS NULL OR specialty = $5)`,
    [new Date(fromMs).toISOString(), new Date(toMs).toISOString(), statuses, filters.branch, filters.specialty],
  );
  const grid = new Map<string, number>();
  for (const row of rows) spread(grid, msOf(row.s), msOf(row.e));
  return { grid, rows: rows.length };
}

export async function getHourlyHeatmap(filters: Filters, mode: HeatmapMode, ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const historyFrom = dayStartMs(addDays(ctx.anchorDate, -28));
  const historyTo = dayStartMs(ctx.anchorDate);
  const horizonFrom = dayStartMs(addDays(ctx.anchorDate, 1));
  const horizonTo = dayStartMs(addDays(ctx.anchorDate, 8));
  const notes: string[] = [];

  let capacity: Map<string, number>;
  let load: Map<string, number>;
  let period: { from: string; to: string };
  let sourceLabel: string;

  if (mode === 'actual') {
    const [cap, appts] = await Promise.all([
      capacityGrid(filters, historyFrom, historyTo),
      appointmentGrid(filters, historyFrom, historyTo, ['attended']),
    ]);
    capacity = cap.grid;
    load = appts.grid;
    period = { from: addDays(ctx.anchorDate, -28), to: addDays(ctx.anchorDate, -1) };
    sourceLabel = 'Факт: минуты состоявшихся приёмов (attended) ÷ минуты смен, последние 28 дней';
  } else if (mode === 'planned') {
    const [cap, appts] = await Promise.all([
      capacityGrid(filters, horizonFrom, horizonTo),
      appointmentGrid(filters, horizonFrom, horizonTo, ['scheduled']),
    ]);
    capacity = cap.grid;
    load = appts.grid;
    period = { from: addDays(ctx.anchorDate, 1), to: addDays(ctx.anchorDate, 7) };
    sourceLabel = 'План: минуты записанных приёмов ÷ минуты смен, следующие 7 дней (неявки не вычитаются)';
  } else {
    // Expected demand: daily forecast × average visit duration × historical hour profile.
    const [cap, profileGrid, forecast] = await Promise.all([
      capacityGrid(filters, horizonFrom, horizonTo),
      appointmentGrid(filters, historyFrom, historyTo, ['attended', 'no_show', 'scheduled']),
      getForecast(filters, ctx),
    ]);
    capacity = cap.grid;
    period = { from: addDays(ctx.anchorDate, 1), to: addDays(ctx.anchorDate, 7) };
    sourceLabel = 'Прогноз: ожидаемые минуты спроса (прогноз визитов × средняя длительность × почасовой профиль 28 дней) ÷ минуты смен';
    const db = await getDb();
    const avgRow = await db.query<{ avg: number | null; n: number }>(
      `SELECT avg(duration_minutes)::float AS avg, count(*)::int AS n FROM appointments
       WHERE scheduled_start_at >= $1 AND scheduled_start_at < $2 AND status IN ('attended','no_show')
         AND ($3::text IS NULL OR branch_id = $3) AND ($4::text IS NULL OR specialty = $4)`,
      [new Date(historyFrom).toISOString(), new Date(historyTo).toISOString(), filters.branch, filters.specialty],
    );
    const avgDuration = Number(avgRow[0]?.avg ?? 0);
    load = new Map();
    if (forecast.meta.degraded || avgDuration <= 0) {
      notes.push('Прогноз недоступен или нет истории для профиля — режим прогноза пуст.');
    } else {
      // Profile: share of each hour within its weekday.
      const weekdayTotals = new Map<number, number>();
      for (const [key, minutes] of profileGrid.grid) {
        const weekday = Number(key.split(':')[0]);
        weekdayTotals.set(weekday, (weekdayTotals.get(weekday) ?? 0) + minutes);
      }
      for (const point of forecast.forecast) {
        if (point.date < period.from || point.date > period.to) continue;
        const weekday = isoWeekday(point.date);
        const total = weekdayTotals.get(weekday) ?? 0;
        if (total <= 0) continue;
        const dayMinutes = point.yhat * avgDuration;
        for (const [key, minutes] of profileGrid.grid) {
          if (Number(key.split(':')[0]) !== weekday) continue;
          load.set(key, (load.get(key) ?? 0) + (dayMinutes * minutes) / total);
        }
      }
      notes.push(`Средняя длительность визита за 28 дней: ${avgDuration.toFixed(1)} мин; метод прогноза: ${forecast.meta.method_label}.`);
    }
  }

  const cells: HeatmapCell[] = [];
  for (const weekday of HEATMAP_WEEKDAYS) {
    for (const hour of HEATMAP_HOURS) {
      const key = `${weekday}:${hour}`;
      const cap = Math.round(capacity.get(key) ?? 0);
      const used = Math.round(load.get(key) ?? 0);
      cells.push({
        weekday,
        hour,
        capacity_minutes: cap,
        load_minutes: used,
        utilization: cap > 0 ? used / cap : null,
        level: levelOf(used, cap),
      });
    }
  }
  const open = cells.filter((cell) => cell.capacity_minutes > 0);
  const totals = open.reduce(
    (acc, cell) => ({ capacity: acc.capacity + cell.capacity_minutes, load: acc.load + cell.load_minutes }),
    { capacity: 0, load: 0 },
  );
  const peaks = [...open].sort((a, b) => (b.utilization ?? 0) - (a.utilization ?? 0)).slice(0, 5);
  const troughs = [...open]
    .filter((cell) => cell.capacity_minutes >= 60)
    .sort((a, b) => (a.utilization ?? 0) - (b.utilization ?? 0))
    .slice(0, 5);

  return {
    mode,
    period,
    source: sourceLabel,
    unit: 'врачебные минуты',
    hours: HEATMAP_HOURS,
    weekdays: HEATMAP_WEEKDAYS,
    cells,
    summary: {
      capacity_minutes: totals.capacity,
      load_minutes: totals.load,
      utilization: totals.capacity > 0 ? totals.load / totals.capacity : null,
      deficit_cells: open.filter((cell) => cell.level === 'deficit').length,
      high_cells: open.filter((cell) => cell.level === 'high').length,
      underload_cells: open.filter((cell) => cell.level === 'underload').length,
      open_cells: open.length,
    },
    peaks,
    troughs,
    thresholds: { underload: 0.55, high: 0.85, deficit: 1 },
    notes,
  };
}

/* ------------------------------------------------------------------ anomalies ----- */

export interface AnomalyItem {
  id: string;
  series: string;
  branch_id: string;
  specialty: string;
  specialty_name: string;
  metric: 'visits' | 'cancellation_rate' | 'no_show_rate';
  metric_label: string;
  date: string;
  value: number;
  numerator: number;
  denominator: number;
  baseline_median: number | null;
  baseline_mad: number | null;
  baseline_n: number;
  z: number | null;
  method: RobustScore['method'];
  direction: 'up' | 'down' | 'none';
  severity: 'critical' | 'warning';
  justification: string;
}

interface DayRow {
  day: string;
  branch_id: string;
  specialty: string;
  total: number;
  cancelled: number;
  attended: number;
  no_show: number;
}

const METRIC_LABELS = {
  visits: 'Записей в день',
  cancellation_rate: 'Доля отмен',
  no_show_rate: 'Доля неявок',
} as const;

const pct = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`);

/**
 * Detection window: the last 14 days before the demo anchor. Baselines:
 *   • visits — same weekday over the previous 8 weeks (weekly seasonality), min 4 points;
 *   • rates  — previous 28 days with ≥ 5 outcomes per day, min 14 points.
 * Days with zero bookings (closed days) are excluded — they are not "zero demand".
 */
export async function getAnomalies(filters: Pick<Filters, 'branch' | 'specialty'>, ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const windowDays = 14;
  const from = addDays(ctx.anchorDate, -(windowDays + 63));
  const rows = await db.query<Record<string, unknown>>(
    `SELECT ${clinicDay('scheduled_start_at')} AS day, branch_id, specialty,
            count(*)::int AS total,
            count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
            count(*) FILTER (WHERE status = 'attended')::int AS attended,
            count(*) FILTER (WHERE status = 'no_show')::int AS no_show
     FROM appointments
     WHERE scheduled_start_at >= $1 AND scheduled_start_at < $2
       AND ($3::text IS NULL OR branch_id = $3) AND ($4::text IS NULL OR specialty = $4)
     GROUP BY 1, 2, 3`,
    [new Date(dayStartMs(from)).toISOString(), new Date(dayStartMs(ctx.anchorDate)).toISOString(), filters.branch, filters.specialty],
  );
  const series = new Map<string, Map<string, DayRow>>();
  for (const row of rows) {
    const key = `${row.branch_id}|${row.specialty}`;
    const map = series.get(key) ?? new Map<string, DayRow>();
    map.set(String(row.day), {
      day: String(row.day),
      branch_id: String(row.branch_id),
      specialty: String(row.specialty),
      total: Number(row.total),
      cancelled: Number(row.cancelled),
      attended: Number(row.attended),
      no_show: Number(row.no_show),
    });
    series.set(key, map);
  }

  const anomalies: AnomalyItem[] = [];
  const diagnostics = { series: series.size, evaluated: 0, insufficient: 0, constant_baseline: 0, mean_ad_fallback: 0 };
  const windowStart = addDays(ctx.anchorDate, -windowDays);

  for (const [key, days] of series) {
    const [branchId, specialty] = key.split('|');
    for (let offset = windowDays; offset >= 1; offset -= 1) {
      const date = addDays(ctx.anchorDate, -offset);
      const today = days.get(date);
      if (!today || today.total === 0) continue;

      // Visits vs same weekday.
      const sameWeekday: number[] = [];
      for (let week = 1; week <= 8; week += 1) {
        const ref = days.get(addDays(date, -7 * week));
        if (ref && ref.total > 0) sameWeekday.push(ref.total);
      }
      const checks: Array<{ metric: AnomalyItem['metric']; value: number; num: number; den: number; baseline: number[]; min: number }> = [
        { metric: 'visits', value: today.total, num: today.total, den: 1, baseline: sameWeekday, min: 4 },
      ];
      const prior: DayRow[] = [];
      for (let back = 1; back <= 28; back += 1) {
        const ref = days.get(addDays(date, -back));
        if (ref) prior.push(ref);
      }
      // Rates need a meaningful denominator: "1 of 5" is noise, not a signal.
      if (today.total >= 10) {
        checks.push({
          metric: 'cancellation_rate',
          value: today.cancelled / today.total,
          num: today.cancelled,
          den: today.total,
          baseline: prior.filter((ref) => ref.total >= 10).map((ref) => ref.cancelled / ref.total),
          min: 14,
        });
      }
      const outcomes = today.attended + today.no_show;
      if (outcomes >= 10) {
        checks.push({
          metric: 'no_show_rate',
          value: today.no_show / outcomes,
          num: today.no_show,
          den: outcomes,
          baseline: prior.filter((ref) => ref.attended + ref.no_show >= 10).map((ref) => ref.no_show / (ref.attended + ref.no_show)),
          min: 14,
        });
      }

      for (const check of checks) {
        const score = robustZ(check.value, check.baseline, check.min);
        diagnostics.evaluated += 1;
        if (score.method === 'insufficient_data') {
          diagnostics.insufficient += 1;
          continue;
        }
        if (score.method === 'constant_baseline') diagnostics.constant_baseline += 1;
        if (score.method === 'mean_ad') diagnostics.mean_ad_fallback += 1;
        if (!score.is_anomaly) continue;
        // Small absolute moves on rates are noise even with a large z (e.g. 0 → 1 of 6).
        if (check.metric !== 'visits' && (Math.abs(check.value - (score.median ?? 0)) < 0.05 || check.num < 3)) continue;
        if (check.metric === 'visits' && Math.abs(check.value - (score.median ?? 0)) < 3) continue;

        const isRate = check.metric !== 'visits';
        const valueText = isRate ? `${pct(check.value)} (${check.num} из ${check.den})` : `${check.value}`;
        const medText = isRate ? pct(score.median) : `${score.median}`;
        const spreadText =
          score.method === 'mad'
            ? `MAD ${isRate ? `${((score.mad ?? 0) * 100).toFixed(1)} п.п.` : score.mad}`
            : score.method === 'mean_ad'
              ? 'MAD = 0 → использовано среднее абсолютное отклонение'
              : 'база постоянна (MAD = 0, отклонений не было)';
        const baselineText = check.metric === 'visits' ? `${score.n} таких же дней недели` : `${score.n} предыдущих дней`;
        anomalies.push({
          id: `${key}|${check.metric}|${date}`,
          series: key,
          branch_id: branchId,
          specialty,
          specialty_name: SPECIALTY_LABELS[specialty]?.ru ?? specialty,
          metric: check.metric,
          metric_label: METRIC_LABELS[check.metric],
          date,
          value: check.value,
          numerator: check.num,
          denominator: check.den,
          baseline_median: score.median,
          baseline_mad: score.mad,
          baseline_n: score.n,
          z: score.z === null ? null : Math.round(score.z * 100) / 100,
          method: score.method,
          direction: score.direction,
          severity: score.z !== null && Math.abs(score.z) >= 5 ? 'critical' : 'warning',
          justification: `${METRIC_LABELS[check.metric]} ${valueText} против медианы ${medText} за ${baselineText}; ${spreadText}${
            score.z !== null ? `; robust z = ${score.z.toFixed(1)}` : ''
          } (порог |z| ≥ 3.5).`,
        });
      }
    }
  }

  // Period comparison: last 7 days vs the 7 before, network-level within the filter.
  const sumRange = (fromDay: string, toDay: string) => {
    let total = 0;
    let cancelled = 0;
    let noShow = 0;
    let outcomes = 0;
    for (const days of series.values()) {
      for (const row of days.values()) {
        if (row.day < fromDay || row.day > toDay) continue;
        total += row.total;
        cancelled += row.cancelled;
        noShow += row.no_show;
        outcomes += row.attended + row.no_show;
      }
    }
    return { total, cancellation_rate: total ? cancelled / total : null, no_show_rate: outcomes ? noShow / outcomes : null };
  };
  const last7 = sumRange(addDays(ctx.anchorDate, -7), addDays(ctx.anchorDate, -1));
  const prev7 = sumRange(addDays(ctx.anchorDate, -14), addDays(ctx.anchorDate, -8));

  // Daily network series for the chart: value + rolling 7-day mean + median band.
  const dailyTotals = new Map<string, { total: number; cancelled: number }>();
  for (const days of series.values()) {
    for (const row of days.values()) {
      const agg = dailyTotals.get(row.day) ?? { total: 0, cancelled: 0 };
      agg.total += row.total;
      agg.cancelled += row.cancelled;
      dailyTotals.set(row.day, agg);
    }
  }
  const chartDays: string[] = [];
  for (let offset = 56; offset >= 1; offset -= 1) chartDays.push(addDays(ctx.anchorDate, -offset));
  const totals = chartDays.map((day) => dailyTotals.get(day)?.total ?? 0);
  const rolling = rollingMean(totals, 7);
  const openDays = totals.filter((value) => value > 0);
  const chart = chartDays.map((day, index) => ({
    date: day,
    visits: totals[index],
    rolling_7d: rolling[index] === null ? null : Math.round((rolling[index] as number) * 10) / 10,
    cancellation_rate: dailyTotals.get(day)?.total ? (dailyTotals.get(day)!.cancelled / dailyTotals.get(day)!.total) : null,
  }));

  anomalies.sort((a, b) => (b.date.localeCompare(a.date)) || Math.abs(b.z ?? 99) - Math.abs(a.z ?? 99));

  return {
    window: { from: windowStart, to: addDays(ctx.anchorDate, -1) },
    method: {
      formula: 'robust z = 0.6745 × (x − медиана) / MAD; аномалия при |z| ≥ 3.5',
      visits_baseline: 'тот же день недели за 8 предыдущих недель (минимум 4 точки)',
      rate_baseline: '28 предыдущих дней с ≥ 10 записями/исходами (минимум 14 точек)',
      guards: [
        'MAD = 0 → среднее абсолютное отклонение × 1.2533; если и оно 0 — фиксируется отклонение от постоянной базы без z',
        'Недостаточная выборка → вердикт не выносится (учитывается в диагностике)',
        'Дни без записей (выходные) исключаются: это не «нулевой спрос»',
        'Минимальный практический эффект: ±5 п.п. и ≥ 3 события для долей, ±3 записи для объёма; день оценивается при ≥ 10 записях',
      ],
    },
    anomalies: anomalies.slice(0, 60),
    total_anomalies: anomalies.length,
    diagnostics,
    comparison: {
      last_7: { from: addDays(ctx.anchorDate, -7), to: addDays(ctx.anchorDate, -1), ...last7 },
      prev_7: { from: addDays(ctx.anchorDate, -14), to: addDays(ctx.anchorDate, -8), ...prev7 },
      visits_change: relativeChange(last7.total, prev7.total),
    },
    chart,
    median_daily_visits: median(openDays),
  };
}

/* --------------------------------------------------------- operations assistant --- */

export interface AssistantInsight {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: 'overload' | 'underload' | 'free_windows' | 'cancellations' | 'unmet_demand' | 'imbalance' | 'no_show';
  title: string;
  problem: string;
  evidence: Array<{ label: string; value: string }>;
  explanation: string;
  action: { label: string; href: string };
  expected_effect: string;
  constraints: string;
  /** Priority score used for ordering (higher first); documented, not a black box. */
  priority: number;
}

const fmtMin = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return hours > 0 ? `${hours} ч ${rest} мин` : `${rest} мин`;
};

export async function getAssistantFeed(filters: Filters, ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const horizonFrom = new Date(ctx.demoNowMs).toISOString();
  const horizonTo = new Date(dayStartMs(addDays(ctx.anchorDate, 8))).toISOString();
  const insights: AssistantInsight[] = [];

  /* 1–2. Overload / underload per branch × specialty × day (planned, horizon). */
  const [capRows, bookedRows, freeRows] = await Promise.all([
    db.query<Record<string, unknown>>(
      `SELECT ${clinicDay('s.starts_at')} AS day, s.branch_id, d.specialty, sum(s.capacity_minutes)::int AS cap
       FROM shifts s JOIN doctors d ON d.doctor_id = s.doctor_id
       WHERE s.starts_at >= $1 AND s.starts_at < $2 AND ($3::text IS NULL OR s.branch_id = $3) AND ($4::text IS NULL OR d.specialty = $4)
       GROUP BY 1, 2, 3`,
      [horizonFrom, horizonTo, filters.branch, filters.specialty],
    ),
    db.query<Record<string, unknown>>(
      `SELECT ${clinicDay('scheduled_start_at')} AS day, branch_id, specialty, sum(duration_minutes)::int AS booked
       FROM appointments WHERE status = 'scheduled' AND scheduled_start_at >= $1 AND scheduled_start_at < $2
         AND ($3::text IS NULL OR branch_id = $3) AND ($4::text IS NULL OR specialty = $4)
       GROUP BY 1, 2, 3`,
      [horizonFrom, horizonTo, filters.branch, filters.specialty],
    ),
    db.query<Record<string, unknown>>(
      `SELECT s.slot_id, s.branch_id, s.doctor_id, s.room_id, s.specialty, s.start_at, s.end_at, s.duration_minutes, s.status,
              sh.starts_at AS shift_start_at, sh.ends_at AS shift_end_at, sh.availability_status AS shift_status
       FROM slots s JOIN shifts sh ON sh.shift_id = s.shift_id
       WHERE s.status = 'free' AND s.start_at >= $1 AND s.start_at < $2
         AND ($3::text IS NULL OR s.branch_id = $3) AND ($4::text IS NULL OR s.specialty = $4)`,
      [horizonFrom, horizonTo, filters.branch, filters.specialty],
    ),
  ]);
  const branchNames = new Map(
    (await db.query<{ branch_id: string; name_ru: string }>(`SELECT branch_id, name_ru FROM branches`)).map((row) => [row.branch_id, row.name_ru]),
  );
  const booked = new Map(bookedRows.map((row) => [`${row.day}|${row.branch_id}|${row.specialty}`, Number(row.booked)]));
  const freeByCell = new Map<string, number>();
  for (const row of freeRows) {
    const key = `${dayKey(msOf(row.start_at as string))}|${row.branch_id}|${row.specialty}`;
    freeByCell.set(key, (freeByCell.get(key) ?? 0) + Number(row.duration_minutes));
  }
  const overloadCells: Array<{ key: string; util: number; cap: number; booked: number }> = [];
  const underloadCells: Array<{ key: string; util: number; cap: number; booked: number; free: number }> = [];
  for (const row of capRows) {
    const key = `${row.day}|${row.branch_id}|${row.specialty}`;
    const cap = Number(row.cap);
    if (cap < 120) continue;
    const used = booked.get(key) ?? 0;
    const util = used / cap;
    if (util >= 0.9) overloadCells.push({ key, util, cap, booked: used });
    const free = freeByCell.get(key) ?? 0;
    if (util < 0.5 && free >= 120) underloadCells.push({ key, util, cap, booked: used, free });
  }
  const describeCell = (key: string) => {
    const [day, branch, specialty] = key.split('|');
    return { day, branch, specialty, label: `${SPECIALTY_LABELS[specialty]?.ru ?? specialty}, ${branchNames.get(branch) ?? branch}, ${day}` };
  };

  overloadCells.sort((a, b) => b.util - a.util);
  if (overloadCells.length > 0) {
    const top = overloadCells.slice(0, 4).map((cell) => ({ ...describeCell(cell.key), ...cell }));
    insights.push({
      id: 'overload',
      severity: overloadCells.some((cell) => cell.util >= 1) ? 'critical' : 'warning',
      category: 'overload',
      title: `Риск перегрузки: ${overloadCells.length} смен(ы) с плановой загрузкой ≥ 90%`,
      problem: `Сильнее всего загружены: ${top.map((cell) => `${cell.label} — ${Math.round(cell.util * 100)}%`).join('; ')}.`,
      evidence: top.map((cell) => ({ label: cell.label, value: `${fmtMin(cell.booked)} из ${fmtMin(cell.cap)}` })),
      explanation: 'Плановая загрузка = минуты записанных приёмов ÷ минуты смен врачей этой специальности в филиале за день. Выше 90% не остаётся буфера на задержки и срочные визиты.',
      action: { label: 'Открыть план смен', href: '/plan' },
      expected_effect: `Чтобы опустить загрузку до 85%, нужно добавить мощность: ${top
        .slice(0, 2)
        .map((cell) => `${cell.label} — +${fmtMin(Math.max(0, Math.ceil(cell.booked / 0.85 - cell.cap)))}`)
        .join('; ')}.`,
      constraints: 'Смены меняет только руководитель; перенос пациентов — только с их согласия. Овербукинг не допускается.',
      priority: 90 + Math.min(9, overloadCells.length),
    });
  }

  /* 3. Free windows that the current waitlist can fill right now (dry run, no writes). */
  const waitlistRows = await db.query<Record<string, unknown>>(
    `SELECT * FROM waitlist WHERE status = 'active' AND ($1::text IS NULL OR branch_id = $1) AND ($2::text IS NULL OR specialty = $2)`,
    [filters.branch, filters.specialty],
  );
  const conflictRows = await db.query<Record<string, unknown>>(
    `SELECT doctor_id, room_id, patient_ref, scheduled_start_at, scheduled_end_at FROM appointments
     WHERE status IN ('scheduled','attended') AND scheduled_start_at >= $1 AND scheduled_start_at < $2`,
    [new Date(ctx.demoNowMs - DAY_MS).toISOString(), horizonTo],
  );
  const index = buildConflictIndex(
    conflictRows.map((row) => ({
      doctor_id: String(row.doctor_id),
      room_id: String(row.room_id),
      patient_ref: String(row.patient_ref),
      start_ms: msOf(row.scheduled_start_at as string),
      end_ms: msOf(row.scheduled_end_at as string),
    })),
  );
  const slotsLike: SlotLike[] = freeRows.map((row) => ({
    slot_id: String(row.slot_id),
    branch_id: String(row.branch_id),
    doctor_id: String(row.doctor_id),
    room_id: String(row.room_id),
    specialty: String(row.specialty),
    start_ms: msOf(row.start_at as string),
    end_ms: msOf(row.end_at as string),
    duration_minutes: Number(row.duration_minutes),
    status: String(row.status),
    shift_start_ms: msOf(row.shift_start_at as string),
    shift_end_ms: msOf(row.shift_end_at as string),
    shift_status: String(row.shift_status),
  }));
  const entries: WaitlistLike[] = waitlistRows.map((row) => ({
    entry_id: String(row.entry_id),
    patient_ref: String(row.patient_ref),
    branch_id: String(row.branch_id),
    specialty: String(row.specialty),
    required_duration_minutes: Number(row.required_duration_minutes),
    created_ms: msOf(row.created_at as string),
    preferred_window: String(row.preferred_window),
    preferred_doctor_id: row.preferred_doctor_id ? String(row.preferred_doctor_id) : null,
    urgency: String(row.urgency),
  }));
  const matchable = assignRecommendations(entries, slotsLike, index, ctx.demoNowMs, 1000);
  const freeMinutesTotal = slotsLike.reduce((sum, slot) => sum + slot.duration_minutes, 0);
  if (matchable.length > 0) {
    const minutes = matchable.reduce((sum, item) => sum + item.slot.duration_minutes, 0);
    const maxWait = Math.max(...matchable.map((item) => item.waiting_days));
    insights.push({
      id: 'free_windows',
      severity: 'warning',
      category: 'free_windows',
      title: `${matchable.length} заявок листа ожидания можно закрыть свободными окнами уже сейчас`,
      problem: `В горизонте 7 дней свободно ${slotsLike.length} слотов (${fmtMin(freeMinutesTotal)}), а ${entries.length} пациентов ждут; максимальное ожидание среди совместимых — ${maxWait} дн.`,
      evidence: [
        { label: 'Совместимых пар «заявка ↔ слот»', value: String(matchable.length) },
        { label: 'Минут, которые займут предложения', value: fmtMin(minutes) },
        { label: 'Активных заявок', value: String(entries.length) },
      ],
      explanation: 'Пробный прогон движка слотов: те же 6 жёстких ограничений и FIFO, что и при генерации. В базе ничего не меняется до решения координатора.',
      action: { label: 'Сформировать рекомендации', href: '/recommendations' },
      expected_effect: `До +${fmtMin(minutes)} плановой загрузки и −${matchable.length} пациентов в очереди при согласии пациентов.`,
      constraints: 'Каждое предложение подтверждает сотрудник; нужно согласие пациента. Риск неявки не влияет на очередь.',
      priority: 80 + Math.min(9, matchable.length / 2),
    });
  }

  underloadCells.sort((a, b) => b.free - a.free);
  if (underloadCells.length > 0) {
    const freeTotal = underloadCells.reduce((sum, cell) => sum + cell.free, 0);
    const top = underloadCells.slice(0, 4).map((cell) => ({ ...describeCell(cell.key), ...cell }));
    insights.push({
      id: 'underload',
      severity: 'info',
      category: 'underload',
      title: `Недозагрузка: ${underloadCells.length} смен(ы) ниже 50%, свободно ${fmtMin(freeTotal)}`,
      problem: `Больше всего свободного времени: ${top.map((cell) => `${cell.label} (${Math.round(cell.util * 100)}%)`).join('; ')}.`,
      evidence: top.map((cell) => ({ label: cell.label, value: `свободно ${fmtMin(cell.free)}` })),
      explanation: 'Плановая загрузка ниже 50% при ≥ 2 ч опубликованных свободных слотов. Это время можно отдать листу ожидания, неудовлетворённому спросу или онлайн-записи.',
      action: { label: 'Открыть мощности', href: '/capacity' },
      expected_effect: 'Каждые 60 минут заполненных окон ≈ +2–4 визита в зависимости от специальности.',
      constraints: 'Сокращать медицинские приёмы ради заполнения нельзя; длительности приёмов нормативные.',
      priority: 50 + Math.min(9, underloadCells.length),
    });
  }

  /* 4. Cancellations / no-show anomalies (robust z). */
  const anomalies = await getAnomalies(filters, ctx);
  const cancelSpikes = anomalies.anomalies.filter((item) => item.metric === 'cancellation_rate' && item.direction === 'up');
  if (cancelSpikes.length > 0) {
    const top = cancelSpikes.slice(0, 3);
    insights.push({
      id: 'cancellations',
      severity: cancelSpikes.some((item) => item.severity === 'critical') ? 'critical' : 'warning',
      category: 'cancellations',
      title: `Всплеск отмен: ${cancelSpikes.length} аномальных дней за 2 недели`,
      problem: top.map((item) => `${item.specialty_name}, ${branchNames.get(item.branch_id) ?? item.branch_id}, ${item.date}`).join('; '),
      evidence: top.map((item) => ({ label: `${item.specialty_name} · ${item.date}`, value: item.justification })),
      explanation: 'Аномалия по robust z-score относительно 28 предыдущих дней того же ряда (медиана/MAD устойчивы к выбросам).',
      action: { label: 'Разобрать отклонения', href: '/intelligence#anomalies' },
      expected_effect: 'Ранняя реакция (подтверждение за 48 ч, лист ожидания на освободившиеся слоты) возвращает часть отменённых минут.',
      constraints: 'Аномалия — сигнал для проверки, а не доказанная причина. Сопоставьте с изменениями расписания.',
      priority: 70 + Math.min(9, cancelSpikes.length),
    });
  }
  const noShowSpikes = anomalies.anomalies.filter((item) => item.metric === 'no_show_rate' && item.direction === 'up');
  if (noShowSpikes.length > 0) {
    insights.push({
      id: 'no_show',
      severity: 'warning',
      category: 'no_show',
      title: `Рост неявок: ${noShowSpikes.length} аномальных дней`,
      problem: noShowSpikes.slice(0, 3).map((item) => `${item.specialty_name}, ${item.date}: ${item.justification}`).join(' '),
      evidence: noShowSpikes.slice(0, 3).map((item) => ({ label: `${item.specialty_name} · ${item.date}`, value: `z = ${item.z ?? '—'}` })),
      explanation: 'Доля неявок от записей с известным исходом, сравнение с 28 предыдущими днями ряда.',
      action: { label: 'Список обзвона', href: '/outreach' },
      expected_effect: 'Напоминание и подтверждение снижают вероятность неявки; эффект оценивается в симуляторе.',
      constraints: 'Высокий риск неявки никогда не освобождает занятый слот и не ухудшает доступ пациента к помощи.',
      priority: 60 + Math.min(9, noShowSpikes.length),
    });
  }

  /* 5. Unmet demand vs capacity. */
  const unmet = await getUnmetOverview({ branch: filters.branch, specialty: filters.specialty }, ctx);
  const gapRows = unmet.gap.filter((row) => row.gap_minutes > 0);
  if (unmet.summary.open > 0) {
    insights.push({
      id: 'unmet_demand',
      severity: gapRows.length > 0 ? 'warning' : 'info',
      category: 'unmet_demand',
      title: `Неудовлетворённый спрос: ${unmet.summary.open} открытых обращений (${fmtMin(unmet.summary.demand_minutes)})`,
      problem:
        gapRows.length > 0
          ? `Спрос превышает свободную мощность: ${gapRows.slice(0, 3).map((row) => `${row.specialty_name} −${fmtMin(row.gap_minutes)}`).join('; ')}.`
          : 'По всем специальностям свободных минут достаточно — обращения можно закрыть процессом записи.',
      evidence: [
        { label: 'Дефицит мощности (нет окон 7 дней)', value: String(unmet.summary.capacity_gap) },
        { label: 'Разрыв процесса (окно есть)', value: String(unmet.summary.process_gap) },
        { label: 'Готовы на альтернативу', value: unmet.summary.accepts_alternative_share === null ? '—' : `${Math.round(unmet.summary.accepts_alternative_share * 100)}%` },
      ],
      explanation: 'Сравнение в минутах: сумма требуемой длительности открытых обращений против свободных опубликованных слотов той же специальности за 7 дней.',
      action: { label: 'Открыть спрос', href: '/demand' },
      expected_effect: `${unmet.summary.process_gap} обращений можно записать сразу; остальные — перевести в лист ожидания.`,
      constraints: unmet.disclaimer,
      priority: 65 + Math.min(9, gapRows.length * 2),
    });
  }

  /* 6. Uneven load between doctors of the same branch × specialty. */
  const doctorRows = await db.query<Record<string, unknown>>(
    `WITH cap AS (
       SELECT s.doctor_id, sum(s.capacity_minutes)::float AS cap FROM shifts s
       WHERE s.starts_at >= $1 AND s.starts_at < $2 GROUP BY 1
     ), bk AS (
       SELECT doctor_id, sum(duration_minutes)::float AS booked FROM appointments
       WHERE status = 'scheduled' AND scheduled_start_at >= $1 AND scheduled_start_at < $2 GROUP BY 1
     )
     SELECT d.doctor_id, d.display_name_ru, d.branch_id, d.specialty, cap.cap, COALESCE(bk.booked, 0) AS booked
     FROM doctors d JOIN cap ON cap.doctor_id = d.doctor_id LEFT JOIN bk ON bk.doctor_id = d.doctor_id
     WHERE ($3::text IS NULL OR d.branch_id = $3) AND ($4::text IS NULL OR d.specialty = $4)`,
    [horizonFrom, horizonTo, filters.branch, filters.specialty],
  );
  const groups = new Map<string, Array<{ name: string; util: number; cap: number }>>();
  for (const row of doctorRows) {
    const cap = Number(row.cap);
    if (cap < 240) continue;
    const key = `${row.branch_id}|${row.specialty}`;
    const list = groups.get(key) ?? [];
    list.push({ name: String(row.display_name_ru), util: Number(row.booked) / cap, cap });
    groups.set(key, list);
  }
  const imbalances = [...groups.entries()]
    .filter(([, list]) => list.length >= 2)
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => b.util - a.util);
      return { key, max: sorted[0], min: sorted[sorted.length - 1], spread: sorted[0].util - sorted[sorted.length - 1].util };
    })
    .filter((item) => item.spread >= 0.3)
    .sort((a, b) => b.spread - a.spread);
  if (imbalances.length > 0) {
    const top = imbalances.slice(0, 3);
    insights.push({
      id: 'imbalance',
      severity: 'info',
      category: 'imbalance',
      title: `Неравномерная загрузка врачей: ${imbalances.length} групп(ы) с разрывом ≥ 30 п.п.`,
      problem: top
        .map((item) => {
          const [branch, specialty] = item.key.split('|');
          return `${SPECIALTY_LABELS[specialty]?.ru ?? specialty}, ${branchNames.get(branch) ?? branch}: ${item.max.name} ${Math.round(item.max.util * 100)}% против ${item.min.name} ${Math.round(item.min.util * 100)}%`;
        })
        .join('; '),
      evidence: top.map((item) => ({ label: item.key.replace('|', ' · '), value: `разрыв ${Math.round(item.spread * 100)} п.п.` })),
      explanation: 'Плановая загрузка каждого врача на 7 дней: записанные минуты ÷ минуты смен. Сравниваются врачи одной специальности в одном филиале.',
      action: { label: 'Матрица врачей', href: '/capacity' },
      expected_effect: 'Направление новых записей к менее загруженному врачу выравнивает очередь без новых смен.',
      constraints: 'Уже записанных пациентов не перемещаем без согласия; предпочтение пациента по врачу сохраняется.',
      priority: 40 + Math.min(9, imbalances.length),
    });
  }

  const severityRank = { critical: 2, warning: 1, info: 0 } as const;
  insights.sort((a, b) => severityRank[b.severity] - severityRank[a.severity] || b.priority - a.priority);
  return {
    generated_at: new Date().toISOString(),
    demo_now: ctx.demoNow,
    horizon: { from: ctx.anchorDate, to: addDays(ctx.anchorDate, 7) },
    insights,
    source: 'deterministic' as const,
    note: 'Лента формируется правилами по данным БД. Языковая модель не используется и чисел не создаёт.',
  };
}
