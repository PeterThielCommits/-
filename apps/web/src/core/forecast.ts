/**
 * 7-day demand forecast service.
 *
 * Serves the offline-backtested model artifact. If the artifact is missing or its snapshot
 * no longer matches the demo clock, the service falls back to a transparent seasonal
 * baseline computed live from the database and says so explicitly (`degraded: true`) —
 * it never shows a made-up number.
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import type { Filters } from './filters';
import { getDemandArtifact } from './model';
import { SPECIALTY_LABELS } from './config';
import { addDays, diffDays, dayStartMs, isoWeekday } from '../lib/time';
import { clinicDay } from './sql';

export interface ForecastPoint {
  date: string;
  weekday: number;
  yhat: number;
  baseline: number;
  lower: number;
  upper: number;
  available_minutes: number;
  booked_minutes: number;
  free_slot_minutes: number;
  free_slots: number;
  capacity_gap: number;
}

export interface ForecastResponse {
  meta: {
    model_version: string;
    method: string;
    method_label: string;
    horizon_days: number;
    trained_at: string;
    data_cutoff: string;
    anchor_date: string;
    beats_baseline: boolean;
    degraded: boolean;
    stale: boolean;
    demo_now: string;
  };
  metrics: {
    selected: { wape: number; mae: number; label: string; method: string } | null;
    baseline: { wape: number; mae: number; label: string } | null
    improvement_pp: number | null;
    comparison: Array<{ method: string; label: string; role: string; wape: number; mae: number; n: number }>;
  };
  history: Array<{ date: string; actual: number; available_minutes: number }>;
  forecast: ForecastPoint[];
  accuracy: { from: string; to: string; by_date: Array<Record<string, string | number>> };
  breakdown_group: 'branch' | 'specialty';
  breakdown: Array<{
    key: string;
    label: string;
    avg_daily_28d: number;
    forecast_total: number;
    share: number;
    residual_std: number;
  }>;
  totals: { forecast: number; baseline: number; lower: number; upper: number; history_avg: number };
  warnings: string[];
  limitations: string[];
  filters: { branch: string | null; specialty: string | null; from: string; to: string };
}

const HISTORY_POINTS = 14;

export async function getForecast(
  filters: Filters,
  ctxIn?: ClinicContext,
  group?: 'branch' | 'specialty',
): Promise<ForecastResponse> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const warnings: string[] = [...filters.warnings];
  const artifact = getDemandArtifact();

  const horizonStart = addDays(ctx.anchorDate, 1);
  const horizonEnd = addDays(ctx.anchorDate, 7);
  const horizonDates: string[] = [];
  for (let offset = 1; offset <= 7; offset += 1) horizonDates.push(addDays(ctx.anchorDate, offset));

  /* ------------------------------------------------------------------- history ----- */
  const historyRows = await db.query<Record<string, unknown>>(
    `SELECT ${clinicDay('scheduled_start_at')} AS day, count(*)::int AS actual
     FROM appointments
     WHERE scheduled_start_at >= $1 AND scheduled_start_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
       AND ($4::text IS NULL OR specialty = $4)
     GROUP BY 1 ORDER BY 1`,
    [
      new Date(dayStartMs(addDays(ctx.anchorDate, -HISTORY_POINTS))).toISOString(),
      new Date(dayStartMs(addDays(ctx.anchorDate, 1))).toISOString(),
      filters.branch,
      filters.specialty,
    ],
  );
  const historyMap = new Map(historyRows.map((row) => [String(row.day), Number(row.actual)]));

  const historyCapacity = await db.query<Record<string, unknown>>(
    `SELECT ${clinicDay('starts_at')} AS day, COALESCE(sum(capacity_minutes), 0)::int AS minutes
     FROM shifts
     WHERE starts_at >= $1 AND starts_at < $2 AND ($3::text IS NULL OR branch_id = $3)
     GROUP BY 1`,
    [
      new Date(dayStartMs(addDays(ctx.anchorDate, -HISTORY_POINTS))).toISOString(),
      new Date(dayStartMs(addDays(ctx.anchorDate, 1))).toISOString(),
      filters.branch,
    ],
  );
  const historyCapacityMap = new Map(historyCapacity.map((row) => [String(row.day), Number(row.minutes)]));

  const history: ForecastResponse['history'] = [];
  for (let offset = -HISTORY_POINTS; offset <= 0; offset += 1) {
    const date = addDays(ctx.anchorDate, offset);
    history.push({
      date,
      actual: historyMap.get(date) ?? 0,
      available_minutes: historyCapacityMap.get(date) ?? 0,
    });
  }

  /* -------------------------------------------------- runtime fallback (no model) ----- */
  const artifactCoversWindow =
    artifact !== null &&
    artifact.network.dates.length >= 7 &&
    artifact.network.dates[0] === horizonStart;

  let degraded = false;
  if (!artifact) {
    degraded = true;
    warnings.push(
      'Артефакт модели прогноза недоступен — показана прозрачная сезонная база (среднее по дню недели за 4 недели), рассчитанная по текущим данным.',
    );
  } else if (!artifactCoversWindow) {
    degraded = true;
    warnings.push(
      `Прогноз в артефакте построен на дату среза ${artifact.data_cutoff}, отличную от текущей демо-даты ${ctx.anchorDate}. Показан пересчёт сезонной базы по актуальным данным.`,
    );
  }

  const seasonal = await computeSeasonalFallback(db, ctx, filters, horizonDates, historyMap);
  const seasonByDate = new Map(seasonal.map((point) => [point.date, point]));

  /* ------------------------------------------------------------------- forecast ----- */
  const series = artifact
    ? artifact.series.filter(
        (item) =>
          (!filters.branch || item.branch_id === filters.branch) &&
          (!filters.specialty || item.specialty === filters.specialty),
      )
    : [];

  const forecast: ForecastPoint[] = horizonDates.map((date) => {
    let yhat = 0;
    let baseline = 0;
    let lower = 0;
    let upper = 0;
    for (const item of series) {
      const point = item.forecast.find((entry) => entry.date === date);
      if (!point) continue;
      yhat += point.yhat;
      baseline += point.baseline;
      lower += point.lower;
      upper += point.upper;
    }
    if (degraded || series.length === 0) {
      const fallback = seasonByDate.get(date);
      yhat = fallback?.yhat ?? 0;
      baseline = fallback?.baseline ?? 0;
      lower = fallback?.lower ?? 0;
      upper = fallback?.upper ?? 0;
    }
    return {
      date,
      weekday: isoWeekday(date),
      yhat: round1(yhat),
      baseline: round1(baseline),
      lower: round1(lower),
      upper: round1(upper),
      available_minutes: 0,
      booked_minutes: 0,
      free_slot_minutes: 0,
      free_slots: 0,
      capacity_gap: 0,
    };
  });

  /* -------------------------------------------------------- capacity overlay -------- */
  const capacityRows = await db.query<Record<string, unknown>>(
    `SELECT ${clinicDay('starts_at')} AS day, COALESCE(sum(capacity_minutes), 0)::int AS minutes
     FROM shifts
     WHERE starts_at >= $1 AND starts_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
     GROUP BY 1`,
    [
      new Date(dayStartMs(horizonStart)).toISOString(),
      new Date(dayStartMs(addDays(horizonEnd, 1))).toISOString(),
      filters.branch,
    ],
  );
  const capacityMap = new Map(capacityRows.map((row) => [String(row.day), Number(row.minutes)]));

  const bookedRows = await db.query<Record<string, unknown>>(
    `SELECT ${clinicDay('scheduled_start_at')} AS day, COALESCE(sum(duration_minutes), 0)::int AS minutes
     FROM appointments
     WHERE status IN ('scheduled','attended','no_show')
       AND scheduled_start_at >= $1 AND scheduled_start_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
       AND ($4::text IS NULL OR specialty = $4)
     GROUP BY 1`,
    [
      new Date(dayStartMs(horizonStart)).toISOString(),
      new Date(dayStartMs(addDays(horizonEnd, 1))).toISOString(),
      filters.branch,
      filters.specialty,
    ],
  );
  const bookedMap = new Map(bookedRows.map((row) => [String(row.day), Number(row.minutes)]));

  const slotRows = await db.query<Record<string, unknown>>(
    `SELECT ${clinicDay('start_at')} AS day,
            count(*) FILTER (WHERE status = 'free')::int AS free_count,
            COALESCE(sum(duration_minutes) FILTER (WHERE status = 'free'), 0)::int AS free_minutes
     FROM slots
     WHERE start_at >= $1 AND start_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
       AND ($4::text IS NULL OR specialty = $4)
     GROUP BY 1`,
    [
      new Date(dayStartMs(horizonStart)).toISOString(),
      new Date(dayStartMs(addDays(horizonEnd, 1))).toISOString(),
      filters.branch,
      filters.specialty,
    ],
  );
  const freeSlotMap = new Map(
    slotRows.map((row) => [String(row.day), { count: Number(row.free_count), minutes: Number(row.free_minutes) }]),
  );

  for (const point of forecast) {
    point.available_minutes = capacityMap.get(point.date) ?? 0;
    point.booked_minutes = bookedMap.get(point.date) ?? 0;
    point.free_slot_minutes = freeSlotMap.get(point.date)?.minutes ?? 0;
    point.free_slots = freeSlotMap.get(point.date)?.count ?? 0;
    // Positive gap = demand exceeds available appointment slots (deficit).
    point.capacity_gap = round1(point.yhat - point.free_slots);
  }

  /* ----------------------------------------------------------------- breakdown ----- */
  const breakdownMap = new Map<string, { key: string; label: string; avg: number; total: number; residual: number }>();
  // Default view: branches network-wide, specialties once a branch is selected.
  const groupMode = group ?? (filters.branch ? 'specialty' : 'branch');
  const branchRows = await db.query<{ branch_id: string; name_ru: string }>('SELECT branch_id, name_ru FROM branches');
  const branchNames = new Map(branchRows.map((row) => [row.branch_id, row.name_ru]));
  for (const item of series) {
    const key = groupMode === 'specialty' ? item.specialty : item.branch_id;
    const label =
      groupMode === 'specialty'
        ? SPECIALTY_LABELS[item.specialty]?.ru ?? item.specialty
        : (branchNames.get(item.branch_id) ?? item.branch_id).replace('MedLine ', '');
    const bucket = breakdownMap.get(key) ?? { key, label, avg: 0, total: 0, residual: 0 };
    bucket.avg += item.avg_daily_28d;
    bucket.total += item.forecast.reduce((sum, point) => sum + point.yhat, 0);
    bucket.residual = Math.max(bucket.residual, item.residual_std);
    breakdownMap.set(key, bucket);
  }
  const forecastTotal = forecast.reduce((sum, point) => sum + point.yhat, 0);
  const breakdown = [...breakdownMap.values()]
    .map((bucket) => ({
      key: bucket.key,
      label: bucket.label,
      avg_daily_28d: round1(bucket.avg),
      forecast_total: round1(bucket.total),
      share: forecastTotal > 0 ? bucket.total / forecastTotal : 0,
      residual_std: round1(bucket.residual),
    }))
    .sort((a, b) => b.forecast_total - a.forecast_total);

  /* ------------------------------------------------------------------- metrics ----- */
  const comparison = artifact?.comparison ?? [];
  const selectedMethod = artifact?.method_selected ?? 'seasonal_naive_runtime';
  const selected = comparison.find((row) => row.method === selectedMethod) ?? null;
  const baseline = comparison.find((row) => row.role === 'baseline') ?? null;

  const totals = {
    forecast: round1(forecast.reduce((sum, point) => sum + point.yhat, 0)),
    baseline: round1(forecast.reduce((sum, point) => sum + point.baseline, 0)),
    lower: round1(forecast.reduce((sum, point) => sum + point.lower, 0)),
    upper: round1(forecast.reduce((sum, point) => sum + point.upper, 0)),
    history_avg: round1(
      history.reduce((sum, point) => sum + point.actual, 0) /
        Math.max(1, history.filter((point) => isoWeekday(point.date) !== 7).length),
    ),
  };

  if (artifact && selected && baseline) {
    const check = diffDays(horizonStart, artifact.data_cutoff);
    if (check > 0 && !artifactCoversWindow) {
      warnings.push('Артефакт прогноза пересчитан на резервной сезонной модели.');
    }
  }

  return {
    meta: {
      model_version: artifact?.model_version ?? 'seasonal-baseline-runtime',
      method: selectedMethod,
      method_label: artifact?.method_selected_label ?? 'Сезонный наивный (расчёт на лету)',
      horizon_days: 7,
      trained_at: artifact?.trained_at ?? new Date().toISOString(),
      data_cutoff: artifact?.data_cutoff ?? ctx.anchorDate,
      anchor_date: ctx.anchorDate,
      beats_baseline: artifact?.beats_baseline ?? true,
      degraded,
      stale: artifact !== null && !artifactCoversWindow,
      demo_now: ctx.demoNow,
    },
    metrics: {
      selected: selected
        ? { wape: selected.wape, mae: selected.mae, label: selected.label, method: selected.method }
        : null,
      baseline: baseline ? { wape: baseline.wape, mae: baseline.mae, label: baseline.label } : null,
      improvement_pp:
        selected && baseline ? round1((baseline.wape - selected.wape) * 100) : null,
      comparison,
    },
    history,
    forecast,
    accuracy: artifact
      ? {
          from: artifact.backtest.from,
          to: artifact.backtest.to,
          by_date: artifact.backtest.by_date,
        }
      : { from: addDays(ctx.anchorDate, -14), to: ctx.anchorDate, by_date: [] },
    breakdown_group: groupMode,
    breakdown,
    totals,
    warnings,
    limitations: artifact?.limitations ?? [
      'Модель недоступна: показана прозрачная сезонная база.',
    ],
    filters: { branch: filters.branch, specialty: filters.specialty, from: filters.from, to: filters.to },
  };
}

/**
 * Transparent seasonal baseline (same weekday, mean of the last 4 weeks), computed live from
 * the database. Used verbatim as a fallback so the screen never breaks.
 */
async function computeSeasonalFallback(
  db: Awaited<ReturnType<typeof getDb>>,
  ctx: ClinicContext,
  filters: Filters,
  horizonDates: string[],
  historyMap: Map<string, number>,
): Promise<Array<{ date: string; yhat: number; baseline: number; lower: number; upper: number }>> {
  const rows = await db.query<Record<string, unknown>>(
    `SELECT ${clinicDay('scheduled_start_at')} AS day, count(*)::int AS actual
     FROM appointments
     WHERE scheduled_start_at >= $1 AND scheduled_start_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
       AND ($4::text IS NULL OR specialty = $4)
     GROUP BY 1 ORDER BY 1`,
    [
      new Date(dayStartMs(addDays(ctx.anchorDate, -29))).toISOString(),
      new Date(dayStartMs(addDays(ctx.anchorDate, 1))).toISOString(),
      filters.branch,
      filters.specialty,
    ],
  );
  const map = new Map(rows.map((row) => [String(row.day), Number(row.actual)]));
  for (const [key, value] of historyMap.entries()) map.set(key, value);

  const weekdaySamples = new Map<number, number[]>();
  for (let offset = -28; offset <= 0; offset += 1) {
    const date = addDays(ctx.anchorDate, offset);
    const weekday = isoWeekday(date);
    const list = weekdaySamples.get(weekday) ?? [];
    list.push(map.get(date) ?? 0);
    weekdaySamples.set(weekday, list);
  }
  const last7 = Array.from({ length: 7 }, (_, index) => map.get(addDays(ctx.anchorDate, -index)) ?? 0);
  const baselineValue = last7.reduce((sum, value) => sum + value, 0) / 7;

  return horizonDates.map((date) => {
    const weekday = isoWeekday(date);
    if (weekday === 7) return { date, yhat: 0, baseline: 0, lower: 0, upper: 0 };
    const samples = weekdaySamples.get(weekday) ?? [];
    const mean = samples.length > 0 ? samples.reduce((sum, value) => sum + value, 0) / samples.length : 0;
    const spread = samples.length > 1 ? Math.sqrt(samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / samples.length) : mean * 0.2;
    return {
      date,
      yhat: round1(mean),
      baseline: round1(baselineValue),
      lower: round1(Math.max(0, mean - 1.28 * spread)),
      upper: round1(mean + 1.28 * spread),
    };
  });
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
