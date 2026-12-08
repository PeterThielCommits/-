/**
 * Симулятор операционных сценариев («что если»).
 *
 * Ключевая идея: это **не** отдельная игрушечная формула. Симулятор берёт те же записи, тот же
 * артефакт модели и те же коэффициенты, что и продовый прогноз, меняет **входные условия**
 * (отправлено напоминание, подтверждено, добавлены слоты/смены) и пересчитывает ожидаемый поток.
 *
 * Поэтому результат воспроизводим и объясним: «охватили напоминанием 60 % записей высокого риска →
 * ожидаемо сохранили 34 визита и 612 минут, которые можно отдать листу ожидания».
 *
 * Чего симулятор НЕ делает:
 *  • не обещает измеренный эффект — это оценка по модели, а не A/B-тест;
 *  • не меняет данные (read-only, как и генерация рекомендаций до подтверждения);
 *  • не учитывает праздники, эпидемии и маркетинг.
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import type { Filters } from './filters';
import { appointmentToRiskInput, predictRisk } from './risk';
import { addDays, dayKey, dayStartMs } from '../lib/time';

export type SimulationTarget = 'high_risk' | 'unconfirmed';

export interface SimulationInput {
  /** Доля записей целевой группы, охваченных напоминанием и подтверждением, 0…100. */
  reminders_pct: number;
  /** Дополнительные слоты сверх опубликованных, в % от числа свободных слотов, 0…20. */
  overbooking_pct: number;
  /** Дополнительные смены врача (по 8 часов), 0…10. */
  extra_shifts: number;
  target: SimulationTarget;
}

export interface SimulationDay {
  date: string;
  appointments: number;
  expected_attended_baseline: number;
  expected_attended_scenario: number;
  expected_no_show_baseline: number;
  expected_no_show_scenario: number;
  free_minutes_baseline: number;
  free_minutes_scenario: number;
  utilization_baseline: number | null;
  utilization_scenario: number | null;
}

export interface SimulationResult {
  meta: {
    demo_now: string;
    horizon_days: number;
    from: string;
    to: string;
    model_version: string | null;
    model_available: boolean;
    generated_at: string;
  };
  inputs: SimulationInput & { branch: string | null; specialty: string | null };
  population: {
    future_appointments: number;
    target_size: number;
    covered: number;
    avg_duration_minutes: number;
    avg_waitlist_minutes: number;
    waitlist_active: number;
  };
  baseline: {
    expected_attended: number;
    expected_no_show: number;
    no_show_minutes: number;
    utilization: number | null;
    free_minutes: number;
    free_slots: number;
  };
  scenario: {
    expected_attended: number;
    expected_no_show: number;
    no_show_minutes: number;
    utilization: number | null;
    free_minutes: number;
    extra_capacity_minutes: number;
    extra_slots: number;
    waitlist_served: number;
    overload_days: number;
  };
  delta: {
    attended_visits: number;
    attended_pct: number;
    /** 80-процентный интервал прироста визитов (P10–P90), бутстрэп по вероятностям модели. */
    interval: { p10: number; p50: number; p90: number; iterations: number; seed: number } | null;
    saved_minutes: number;
    no_show_minutes_saved: number;
    utilization_pp: number | null;
    waitlist_served: number;
    overload_days: number;
  };
  days: SimulationDay[];
  assumptions: string[];
  warnings: string[];
  disclaimer: string;
}

const AVG_SHIFT_MINUTES = 480;
const DEFAULT_DURATION = 20;
const OVERLOAD_THRESHOLD = 0.9;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/** Приводит пользовательский ввод к безопасным границам (сервер — последняя линия защиты). */
export function normalizeInput(raw: Partial<SimulationInput> | undefined): SimulationInput {
  return {
    reminders_pct: clamp(Math.round(Number(raw?.reminders_pct ?? 0)) || 0, 0, 100),
    overbooking_pct: clamp(Math.round(Number(raw?.overbooking_pct ?? 0)) || 0, 0, 20),
    extra_shifts: clamp(Math.round(Number(raw?.extra_shifts ?? 0)) || 0, 0, 10),
    target: raw?.target === 'unconfirmed' ? 'unconfirmed' : 'high_risk',
  };
}

function localDay(value: unknown): string {
  const ms = typeof value === 'number' ? value : Date.parse(String(value));
  return dayKey(ms);
}

export interface ScoredAppointment {
  id: string;
  probability: number | null;
  upgraded: number | null;
  duration: number;
  day: string;
}

export interface FlowAggregate {
  baseline_attended: number;
  scenario_attended: number;
  saved_minutes: number;
  baseline_no_show_minutes: number;
  per_day: Map<
    string,
    { appointments: number; base: number; scenario: number; baseNoShow: number; scenarioNoShow: number }
  >;
}

/**
 * Чистая функция ожидаемого потока: используется и симулятором, и юнит-тестами.
 * Всё, что здесь есть, — сумма вероятностей: никакой скрытой логики и никакого доступа к БД,
 * поэтому результат легко проверить «на бумаге».
 */
/**
 * Бутстрэп прироста визитов: сэмплируем явку каждой записи по её вероятности.
 *
 * Зачем: точечная оценка «+28 визитов» выглядит точнее, чем есть на самом деле. Мы честно
 * показываем коридор P10–P90, который получается, если каждая запись приходит/не приходит
 * случайно со своей вероятностью. PRNG детерминирован (seed), поэтому цифры воспроизводимы.
 */
export function bootstrapAttendanceDelta(
  items: ScoredAppointment[],
  covered: Set<string>,
  options: { iterations?: number; seed?: number } = {},
): { p10: number; p50: number; p90: number; mean: number; iterations: number; seed: number } {
  const iterations = Math.max(1, Math.min(options.iterations ?? 300, 2000));
  const seed = options.seed ?? 42;
  let state = seed >>> 0;
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Парная выборка: для каждой записи берём один латентный порог «склонности прийти» и
  // сравниваем его с вероятностью неявки до и после напоминания. Поэтому запись, которую
  // напоминание не меняет, не добавляет случайного шума: прирост появляется только там,
  // где сценарий реально улучшил шанс прихода.
  const deltas: number[] = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let delta = 0;
    for (const item of items) {
      const threshold = uniform();
      const base = clampProbability(item.probability);
      const scenario = covered.has(item.id) ? clampProbability(item.upgraded) : base;
      const attendedBase = threshold >= base ? 1 : 0;
      const attendedScenario = threshold >= scenario ? 1 : 0;
      delta += attendedScenario - attendedBase;
    }
    deltas.push(delta);
  }

  deltas.sort((a, b) => a - b);
  const percentile = (value: number) => {
    const position = (deltas.length - 1) * value;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    if (lower === upper) return deltas[lower];
    return deltas[lower] + (deltas[upper] - deltas[lower]) * (position - lower);
  };
  const mean = deltas.reduce((sum, value) => sum + value, 0) / deltas.length;
  return {
    p10: Math.round(percentile(0.1)),
    p50: Math.round(percentile(0.5)),
    p90: Math.round(percentile(0.9)),
    mean: Math.round(mean * 10) / 10,
    iterations,
    seed,
  };
}

const clampProbability = (value: number | null | undefined) => {
  if (value === null || value === undefined || Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
};

export function aggregateFlow(items: ScoredAppointment[], covered: Set<string>): FlowAggregate {
  let baselineAttended = 0;
  let scenarioAttended = 0;
  let savedMinutes = 0;
  let baselineNoShowMinutes = 0;
  const perDay: FlowAggregate['per_day'] = new Map();

  for (const item of items) {
    const p = item.probability ?? 0;
    const improved = covered.has(item.id) && item.upgraded !== null ? item.upgraded : p;
    baselineAttended += 1 - p;
    scenarioAttended += 1 - improved;
    savedMinutes += (p - improved) * item.duration;
    baselineNoShowMinutes += p * item.duration;
    const bucket =
      perDay.get(item.day) ?? { appointments: 0, base: 0, scenario: 0, baseNoShow: 0, scenarioNoShow: 0 };
    bucket.appointments += 1;
    bucket.base += 1 - p;
    bucket.scenario += 1 - improved;
    bucket.baseNoShow += p;
    bucket.scenarioNoShow += improved;
    perDay.set(item.day, bucket);
  }

  return {
    baseline_attended: baselineAttended,
    scenario_attended: scenarioAttended,
    saved_minutes: savedMinutes,
    baseline_no_show_minutes: baselineNoShowMinutes,
    per_day: perDay,
  };
}

interface DaySlots {
  free_minutes: number;
  free_count: number;
  booked_minutes: number;
}

export async function simulateScenario(
  filters: Filters,
  rawInput: Partial<SimulationInput> | undefined,
  ctxIn?: ClinicContext,
): Promise<SimulationResult> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const input = normalizeInput(rawInput);

  const horizonDays = 7;
  const fromIso = new Date(ctx.demoNowMs).toISOString();
  const toIso = new Date(dayStartMs(addDays(ctx.anchorDate, horizonDays + 1))).toISOString();
  const scope = [filters.branch, filters.specialty];

  const appointments = await db.query<Record<string, any>>(
    `SELECT * FROM appointments
      WHERE status = 'scheduled'
        AND scheduled_start_at >= $1 AND scheduled_start_at < $2
        AND ($3::text IS NULL OR branch_id = $3)
        AND ($4::text IS NULL OR specialty = $4)
      ORDER BY scheduled_start_at
      LIMIT 4000`,
    [fromIso, toIso, ...scope],
  );

  const slotRows = await db.query<Record<string, any>>(
    `SELECT ${localDaySql('start_at')} AS day,
            count(*) FILTER (WHERE status = 'free')::int AS free_count,
            COALESCE(sum(duration_minutes) FILTER (WHERE status = 'free'), 0)::int AS free_minutes,
            COALESCE(sum(duration_minutes) FILTER (WHERE status = 'booked'), 0)::int AS booked_minutes
       FROM slots
      WHERE start_at >= $1 AND start_at < $2
        AND ($3::text IS NULL OR branch_id = $3)
        AND ($4::text IS NULL OR specialty = $4)
      GROUP BY 1`,
    [fromIso, toIso, ...scope],
  );

  const waitlistRows = await db.query<Record<string, any>>(
    `SELECT count(*)::int AS active,
            COALESCE(avg(required_duration_minutes), $3)::float8 AS avg_minutes
       FROM waitlist
      WHERE status = 'active'
        AND ($1::text IS NULL OR branch_id = $1)
        AND ($2::text IS NULL OR specialty = $2)`,
    [filters.branch, filters.specialty, DEFAULT_DURATION],
  );

  const daySlots = new Map<string, DaySlots>();
  for (const row of slotRows) {
    daySlots.set(String(row.day), {
      free_minutes: Number(row.free_minutes ?? 0),
      free_count: Number(row.free_count ?? 0),
      booked_minutes: Number(row.booked_minutes ?? 0),
    });
  }

  const freeSlots = [...daySlots.values()].reduce((sum, day) => sum + day.free_count, 0);
  const freeMinutes = [...daySlots.values()].reduce((sum, day) => sum + day.free_minutes, 0);
  const slotBookedMinutes = [...daySlots.values()].reduce((sum, day) => sum + day.booked_minutes, 0);
  const waitlistActive = Number(waitlistRows[0]?.active ?? 0);
  const waitlistAvg = Number(waitlistRows[0]?.avg_minutes ?? DEFAULT_DURATION) || DEFAULT_DURATION;

  const scored = appointments.map((row) => {
    const riskInput = appointmentToRiskInput(row);
    const prediction = ctx.mlEnabled ? predictRisk(riskInput) : null;
    const upgraded = prediction
      ? predictRisk({ ...riskInput, reminder_sent: true, confirmation_status: 'confirmed' })
      : null;
    return {
      row,
      probability: prediction?.probability ?? null,
      level: prediction?.level ?? null,
      upgraded: upgraded?.probability ?? null,
      duration: Number(row.duration_minutes ?? DEFAULT_DURATION) || DEFAULT_DURATION,
      day: localDay(row.scheduled_start_at),
    };
  });

  const modelAvailable = ctx.mlEnabled && scored.some((item) => item.probability !== null);
  const avgDuration = scored.length
    ? round(scored.reduce((sum, item) => sum + item.duration, 0) / scored.length, 1)
    : DEFAULT_DURATION;

  // Целевая группа: высокий риск либо все неподтверждённые. Сортировка по вероятности — при
  // частичном охвате напоминание получают самые рискованные, как и в очереди обзвона.
  const targetPool = scored
    .filter((item) => item.probability !== null)
    .filter((item) =>
      input.target === 'unconfirmed'
        ? String(item.row.confirmation_status ?? 'unconfirmed') !== 'confirmed'
        : item.level === 'high',
    )
    .sort((a, b) => (b.probability ?? 0) - (a.probability ?? 0));

  const coveredCount = Math.round((targetPool.length * input.reminders_pct) / 100);
  const covered = new Set(targetPool.slice(0, coveredCount).map((item) => item.row.appointment_id));

  const flowItems: ScoredAppointment[] = scored.map((item) => ({
    id: String(item.row.appointment_id),
    probability: item.probability,
    upgraded: item.upgraded,
    duration: item.duration,
    day: item.day,
  }));
  const flow = aggregateFlow(flowItems, covered);
  // Коридор считаем всегда (в том числе при нулевом покрытии): тогда «ноль» — это ноль,
  // а не отсутствие поля, и клиенту не нужно угадывать смысл null.
  const interval = flowItems.length > 0 ? bootstrapAttendanceDelta(flowItems, covered) : null;
  const { per_day: perDay } = flow;
  const baselineAttended = flow.baseline_attended;
  const scenarioAttended = flow.scenario_attended;
  const savedMinutes = flow.saved_minutes;

  const extraSlots = Math.round((freeSlots * input.overbooking_pct) / 100);
  const extraCapacityMinutes = extraSlots * avgDuration + input.extra_shifts * AVG_SHIFT_MINUTES;
  const freedMinutes = Math.max(0, savedMinutes);

  // Освободившиеся минуты в первую очередь отдаём листу ожидания, затем — новой мощности.
  const servedFromFreed = Math.min(waitlistActive, Math.floor(freedMinutes / waitlistAvg));
  const servedFromCapacity = Math.min(
    Math.max(0, waitlistActive - servedFromFreed),
    Math.floor(extraCapacityMinutes / waitlistAvg),
  );
  const waitlistServed = servedFromFreed + servedFromCapacity;
  const servedMinutes = waitlistServed * waitlistAvg;

  const capacityBaseline = slotBookedMinutes + freeMinutes;
  const utilizationBaseline = capacityBaseline > 0 ? slotBookedMinutes / capacityBaseline : null;
  const utilizationScenario =
    capacityBaseline + extraCapacityMinutes > 0
      ? (slotBookedMinutes + servedMinutes) / (capacityBaseline + extraCapacityMinutes)
      : null;

  const baselineNoShowMinutes = flow.baseline_no_show_minutes;
  const scenarioNoShowMinutes = Math.max(0, baselineNoShowMinutes - savedMinutes);

  const dates = [...new Set([...perDay.keys(), ...daySlots.keys()])].sort();
  const daysShare = Math.max(1, dates.length);

  const days: SimulationDay[] = dates.map((date) => {
    const bucket = perDay.get(date) ?? { appointments: 0, base: 0, scenario: 0, baseNoShow: 0, scenarioNoShow: 0 };
    const slots = daySlots.get(date) ?? { free_minutes: 0, free_count: 0, booked_minutes: 0 };
    const dayCapacity = slots.booked_minutes + slots.free_minutes;
    const extraShare = extraCapacityMinutes / daysShare;
    const servedShare = servedMinutes / daysShare;
    return {
      date,
      appointments: bucket.appointments,
      expected_attended_baseline: round(bucket.base, 1),
      expected_attended_scenario: round(bucket.scenario, 1),
      expected_no_show_baseline: round(bucket.baseNoShow, 1),
      expected_no_show_scenario: round(bucket.scenarioNoShow, 1),
      free_minutes_baseline: slots.free_minutes,
      free_minutes_scenario: Math.round(Math.max(0, slots.free_minutes - servedShare)),
      utilization_baseline: dayCapacity > 0 ? round(slots.booked_minutes / dayCapacity, 3) : null,
      utilization_scenario:
        dayCapacity + extraShare > 0 ? round((slots.booked_minutes + servedShare) / (dayCapacity + extraShare), 3) : null,
    };
  });

  const overloadDaysBaseline = days.filter((day) => (day.utilization_baseline ?? 0) > OVERLOAD_THRESHOLD).length;
  const overloadDaysScenario = days.filter((day) => (day.utilization_scenario ?? 0) > OVERLOAD_THRESHOLD).length;
  const attendedDelta = scenarioAttended - baselineAttended;

  const assumptions = [
    'Эффект напоминания и подтверждения рассчитан коэффициентами той же модели, что и прогноз неявки: меняются только признаки «напоминание отправлено» и «подтверждено».',
    `При частичном охвате (${input.reminders_pct} %) напоминание получают записи с наибольшей вероятностью неявки — тот же приоритет, что и в очереди обзвона.`,
    `Одна дополнительная смена = ${AVG_SHIFT_MINUTES} минут одного врача; дополнительный слот = средняя длительность приёма ${avgDuration} мин.`,
    `Средняя длительность заявки листа ожидания — ${round(waitlistAvg, 0)} мин; освободившиеся минуты в первую очередь отдаются листу ожидания.`,
    `Перегрузкой считается день с утилизацией выше ${Math.round(OVERLOAD_THRESHOLD * 100)} %.`,
  ];

  const warnings: string[] = [];
  if (!modelAvailable) {
    warnings.push(
      'ML-модуль недоступен: эффект напоминаний не рассчитан, показаны только изменения мощности и листа ожидания.',
    );
  }
  if (input.overbooking_pct > 10) {
    warnings.push('Перебронирование выше 10 % повышает риск накладок — проверьте буферы врачей и кабинетов.');
  }
  if (overloadDaysScenario > overloadDaysBaseline) {
    warnings.push(
      `Сценарий добавляет перегрузку в ${overloadDaysScenario - overloadDaysBaseline} дн. — распределите смены по дням с наименьшей загрузкой.`,
    );
  }
  if (waitlistActive === 0) {
    warnings.push('В выбранном срезе нет активных заявок листа ожидания — новой мощности некому достаться.');
  }

  return {
    meta: {
      demo_now: ctx.demoNow,
      horizon_days: horizonDays,
      from: ctx.anchorDate,
      to: addDays(ctx.anchorDate, horizonDays),
      model_version: modelAvailable ? 'noshow-lr-v1.0.0' : null,
      model_available: modelAvailable,
      generated_at: new Date().toISOString(),
    },
    inputs: { ...input, branch: filters.branch, specialty: filters.specialty },
    population: {
      future_appointments: appointments.length,
      target_size: targetPool.length,
      covered: covered.size,
      avg_duration_minutes: avgDuration,
      avg_waitlist_minutes: round(waitlistAvg, 0),
      waitlist_active: waitlistActive,
    },
    baseline: {
      expected_attended: round(baselineAttended, 1),
      expected_no_show: round(scored.length - baselineAttended, 1),
      no_show_minutes: round(baselineNoShowMinutes, 0),
      utilization: utilizationBaseline === null ? null : round(utilizationBaseline, 3),
      free_minutes: freeMinutes,
      free_slots: freeSlots,
    },
    scenario: {
      expected_attended: round(scenarioAttended, 1),
      expected_no_show: round(scored.length - scenarioAttended, 1),
      no_show_minutes: round(scenarioNoShowMinutes, 0),
      utilization: utilizationScenario === null ? null : round(utilizationScenario, 3),
      free_minutes: Math.round(Math.max(0, freeMinutes - servedMinutes)),
      extra_capacity_minutes: Math.round(extraCapacityMinutes),
      extra_slots: extraSlots,
      waitlist_served: waitlistServed,
      overload_days: overloadDaysScenario,
    },
    delta: {
      attended_visits: round(attendedDelta, 1),
      attended_pct: baselineAttended > 0 ? round((attendedDelta / baselineAttended) * 100, 1) : 0,
      interval,
      saved_minutes: round(freedMinutes, 0),
      no_show_minutes_saved: round(scenarioNoShowMinutes === 0 ? 0 : savedMinutes, 0),
      utilization_pp:
        utilizationBaseline !== null && utilizationScenario !== null
          ? round((utilizationScenario - utilizationBaseline) * 100, 1)
          : null,
      waitlist_served: waitlistServed,
      overload_days: overloadDaysScenario - overloadDaysBaseline,
    },
    days,
    assumptions,
    warnings,
    disclaimer:
      'Оценка получена моделью на синтетических данных и не является гарантией результата. ' +
      'Итоговые цифры даёт пилот: рандомизированная группа обзвона и сравнение с контрольной.',
  };
}

/** Локальная дата (UTC+5) одной SQL-функцией — без `AT TIME ZONE` и без JS-дат в параметрах. */
function localDaySql(column: string): string {
  return `to_char((${column} + interval '5 hours'), 'YYYY-MM-DD')`;
}
