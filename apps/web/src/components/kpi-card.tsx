'use client';

import { useState } from 'react';
import type { Kpi } from '@/core/kpis';
import { Badge, Card, InfoHint, ProgressBar, cn } from './ui';

/**
 * KPI card that always exposes numerator / denominator / period / formula —
 * a judge can verify every number without reading the code.
 */
export function KpiCard({ kpi, loading }: { kpi: Kpi; loading?: boolean }) {
  const [open, setOpen] = useState(false);

  const trendLabel =
    kpi.trend && kpi.trend.previous !== null
      ? `${kpi.trend.direction === 'up' ? '▲' : kpi.trend.direction === 'down' ? '▼' : '='} ${formatDelta(kpi)}`
      : null;

  const trendGood =
    kpi.trend && kpi.higher_is_better !== null
      ? kpi.higher_is_better
        ? (kpi.trend.delta ?? 0) > 0
        : (kpi.trend.delta ?? 0) < 0
      : null;

  return (
    <Card className={cn('card-pad transition-shadow hover:shadow-pop', loading && 'opacity-60')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-ink-faint">
            {kpi.label}
            <InfoHint text={`${kpi.formula}. ${kpi.hint}`} />
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-ink tabular">{kpi.display}</p>
        </div>
        {trendLabel ? (
          <Badge
            tone={trendGood === null ? 'neutral' : trendGood ? 'success' : 'warning'}
            className="shrink-0"
            dot={trendGood === null ? undefined : trendGood ? 'bg-emerald-500' : 'bg-amber-500'}
          >
            {trendLabel}
          </Badge>
        ) : null}
      </div>

      {kpi.unit === 'percent' && kpi.value !== null ? (
        <ProgressBar
          value={kpi.value}
          className="mt-2"
          tone={kpi.status === 'bad' ? 'danger' : kpi.status === 'warn' ? 'warning' : 'brand'}
          label={kpi.label}
        />
      ) : null}

      <p className="mt-2 text-[11px] leading-snug text-ink-muted">
        <span className="tabular font-medium text-ink-soft">{formatNumber(kpi.numerator)}</span>
        {kpi.denominator !== null ? (
          <>
            {' ÷ '}
            <span className="tabular font-medium text-ink-soft">{formatNumber(kpi.denominator)}</span>
          </>
        ) : null}
        <span className="text-ink-faint">
          {' '}
          · {kpi.period_from} → {kpi.period_to}
        </span>
      </p>

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="mt-1 text-[10px] font-medium text-brand-700 hover:underline"
        aria-expanded={open}
      >
        {open ? 'Скрыть расчёт' : 'Как посчитано?'}
      </button>

      {open ? (
        <div className="mt-1 space-y-1 rounded-md bg-slate-50 p-2 text-[10px] leading-relaxed text-ink-muted">
          <p>
            <span className="font-medium text-ink-soft">Формула:</span> {kpi.formula}
          </p>
          <p>
            <span className="font-medium text-ink-soft">Числитель:</span> {kpi.numerator_label} ={' '}
            {formatNumber(kpi.numerator)}
          </p>
          <p>
            <span className="font-medium text-ink-soft">Знаменатель:</span> {kpi.denominator_label} ={' '}
            {formatNumber(kpi.denominator)}
          </p>
          <p>
            <span className="font-medium text-ink-soft">Период:</span> {kpi.period_from} — {kpi.period_to}
          </p>
          {kpi.trend ? (
            <p>
              <span className="font-medium text-ink-soft">Предыдущий период:</span>{' '}
              {formatNumber(kpi.trend.previous, kpi.unit === 'percent' ? 3 : 0)}
            </p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function formatNumber(value: number | null, precision = 0): string {
  if (value === null) return '—';
  return value.toLocaleString('ru-RU', { maximumFractionDigits: precision });
}

function formatDelta(kpi: Kpi): string {
  const delta = kpi.trend?.delta ?? 0;
  if (kpi.unit === 'percent') return `${(delta * 100).toFixed(1)} п.п.`;
  return `${Math.round(delta).toLocaleString('ru-RU')}`;
}
