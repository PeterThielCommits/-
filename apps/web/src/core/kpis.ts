/**
 * KPI definitions — every number in the UI is computed here from database aggregates.
 * Nothing is hardcoded: each KPI carries numerator, denominator, formula, unit and period so
 * the interface can always explain "why this number".
 */

export type KpiUnit = 'count' | 'percent' | 'minutes';

export interface Kpi {
  key: string;
  label: string;
  value: number | null;
  display: string;
  unit: KpiUnit;
  numerator: number | null;
  denominator: number | null;
  numerator_label: string;
  denominator_label: string;
  formula: string;
  hint: string;
  period_from: string;
  period_to: string;
  precision: number;
  higher_is_better: boolean | null;
  trend: { previous: number | null; delta: number | null; direction: 'up' | 'down' | 'flat' } | null;
  status: 'good' | 'warn' | 'bad' | 'neutral';
}

export function safeRatio(numerator: number, denominator: number): number | null {
  if (!denominator || denominator <= 0) return null;
  return numerator / denominator;
}

export function formatPercent(value: number | null, precision = 1): string {
  if (value === null) return '—';
  return `${(value * 100).toFixed(precision)}%`;
}

export function formatNumber(value: number | null, precision = 0): string {
  if (value === null) return '—';
  return value.toLocaleString('ru-RU', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

export function trendOf(current: number | null, previous: number | null): Kpi['trend'] {
  if (current === null || previous === null) return null;
  const delta = current - previous;
  return {
    previous,
    delta,
    direction: Math.abs(delta) < 1e-9 ? 'flat' : delta > 0 ? 'up' : 'down',
  };
}

export interface KpiInput {
  key: string;
  label: string;
  value: number | null;
  unit: KpiUnit;
  numerator: number | null;
  denominator: number | null;
  numerator_label: string;
  denominator_label: string;
  formula: string;
  hint: string;
  period: { from: string; to: string };
  precision?: number;
  higher_is_better?: boolean | null;
  previous?: number | null;
  thresholds?: { good?: number; warn?: number; higher_is_good?: boolean };
}

export function makeKpi(input: KpiInput): Kpi {
  const precision = input.precision ?? (input.unit === 'percent' ? 1 : 0);
  const display =
    input.unit === 'percent'
      ? formatPercent(input.value, precision)
      : input.unit === 'minutes'
        ? input.value === null
          ? '—'
          : `${formatNumber(input.value, precision)} мин`
        : formatNumber(input.value, precision);

  let status: Kpi['status'] = 'neutral';
  if (input.thresholds && input.value !== null) {
    const { good, warn, higher_is_good = true } = input.thresholds;
    if (higher_is_good) {
      if (good !== undefined && input.value >= good) status = 'good';
      else if (warn !== undefined && input.value >= warn) status = 'warn';
      else status = 'bad';
    } else {
      if (good !== undefined && input.value <= good) status = 'good';
      else if (warn !== undefined && input.value <= warn) status = 'warn';
      else status = 'bad';
    }
  }

  return {
    ...input,
    precision,
    display,
    period_from: input.period.from,
    period_to: input.period.to,
    higher_is_better: input.higher_is_better ?? null,
    trend: trendOf(input.value, input.previous ?? null),
    status,
  };
}
