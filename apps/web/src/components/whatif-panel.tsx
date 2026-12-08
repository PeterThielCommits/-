'use client';

import { useEffect, useRef, useState } from 'react';
import { apiPost, ApiClientError } from '@/lib/client';
import { useApp } from './providers';
import { Badge, Button, ErrorState, InfoHint, SectionCard, Skeleton, cn } from './ui';
import type { WhatIfInput, WhatIfResult as ServerResult, WhatIfState } from '@/core/whatif';

// Границы приходят из API (единый источник правды) — клиент не импортирует серверный код.
type Limits = Record<string, [number, number]>;
type WhatIfResult = ServerResult & { limits?: Limits };
const FALLBACK_LIMITS: Limits = { work_time_pct: [-30, 30], appointments_pct: [-30, 50], no_show_pct: [0, 60], recovery_pct: [0, 100], resources_pct: [-30, 50] };

/**
 * Сценарная модель мощности: руководитель двигает рычаги и сразу видит BEFORE / AFTER.
 * Это оценка при заданных допущениях, а не доказанный результат; овербукинг модель не допускает.
 */

type Levers = Required<Omit<WhatIfInput, 'no_show_pct'>> & { no_show_pct: number | null };
const START: Levers = { work_time_pct: 0, appointments_pct: 0, no_show_pct: null, recovery_pct: 0, resources_pct: 0, price_per_visit: 10000 };

const SLIDERS: Array<{ key: string; label: string; hint: string; unit: string; step: number }> = [
  { key: 'work_time_pct', label: 'Рабочее время врачей', hint: 'Изменение доступных минут смен', unit: '%', step: 5 },
  { key: 'appointments_pct', label: 'Количество записей', hint: 'Изменение спроса (число записей)', unit: '%', step: 5 },
  { key: 'no_show_pct', label: 'Доля неявок', hint: 'Сценарная доля неявок (по умолчанию — фактическая за 28 дней)', unit: '%', step: 1 },
  { key: 'recovery_pct', label: 'Восстановление слотов', hint: 'Доля отменённых слотов, которую удаётся заполнить из листа ожидания', unit: '%', step: 5 },
  { key: 'resources_pct', label: 'Ресурсы (кабинеты)', hint: 'Изменение доступных кабинетов и оборудования', unit: '%', step: 5 },
];

const nf = (value: number, digits = 0) => value.toLocaleString('ru-RU', { maximumFractionDigits: digits, minimumFractionDigits: digits });
const pct = (value: number | null) => (value === null ? '—' : `${nf(value * 100, 1)}%`);
const signed = (value: number, digits = 0) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${nf(Math.abs(value), digits)}`;

const ROWS: Array<{ label: string; get: (s: WhatIfState) => string; delta?: (a: WhatIfState, b: WhatIfState) => { text: string; good: boolean | null } }> = [
  { label: 'Спрос, визитов', get: (s) => nf(s.demand_visits) },
  { label: 'Мощность, мин', get: (s) => nf(s.capacity_minutes) },
  { label: 'Записано, визитов', get: (s) => nf(s.scheduled_visits) },
  { label: 'Плановая загрузка', get: (s) => pct(s.planned_utilization) },
  { label: 'Дефицит, визитов', get: (s) => nf(s.deficit_visits), delta: (b, a) => ({ text: signed(a.deficit_visits - b.deficit_visits), good: a.deficit_visits === b.deficit_visits ? null : a.deficit_visits < b.deficit_visits }) },
  { label: 'Восстановлено слотов', get: (s) => nf(s.recovered_visits, 1), delta: (b, a) => ({ text: signed(a.recovered_visits - b.recovered_visits, 1), good: a.recovered_visits === b.recovered_visits ? null : a.recovered_visits > b.recovered_visits }) },
  { label: 'Состоявшихся визитов', get: (s) => nf(s.completed_visits, 1), delta: (b, a) => ({ text: signed(a.completed_visits - b.completed_visits, 1), good: a.completed_visits === b.completed_visits ? null : a.completed_visits > b.completed_visits }) },
  { label: 'Фактическая загрузка', get: (s) => pct(s.actual_utilization), delta: (b, a) => ({ text: a.actual_utilization === null || b.actual_utilization === null ? '—' : `${signed((a.actual_utilization - b.actual_utilization) * 100, 1)} п.п.`, good: null }) },
  { label: 'Выручка, ₸', get: (s) => nf(s.revenue), delta: (b, a) => ({ text: signed(a.revenue - b.revenue), good: a.revenue === b.revenue ? null : a.revenue > b.revenue }) },
];

export function WhatIfPanel() {
  const { filters } = useApp();
  const [levers, setLevers] = useState<Levers>(START);
  const [result, setResult] = useState<WhatIfResult | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);

  useEffect(() => {
    const current = ++seq.current;
    // Debounce: dragging a slider must not fire a request per pixel.
    const timer = setTimeout(() => {
      apiPost<WhatIfResult>('/simulate/whatif', levers, { branch: filters.branch || undefined, specialty: filters.specialty || undefined })
        .then((data) => {
          if (current !== seq.current) return;
          setResult(data);
          setError(null);
        })
        .catch((caught: ApiClientError) => current === seq.current && setError(caught))
        .finally(() => current === seq.current && setLoading(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [levers, filters.branch, filters.specialty]);

  const set = (key: string, value: number | null) => setLevers((prev) => ({ ...prev, [key]: value }));
  const noShowBase = result?.baseline.no_show_rate ?? null;

  return (
    <SectionCard
      id="whatif"
      title="Сценарий мощности: что если…"
      subtitle="Двигайте рычаги — модель пересчитает загрузку, состоявшиеся визиты, дефицит и экономический эффект. Данные не меняются."
      action={<Badge tone="neutral">оценка, а не обещание</Badge>}
    >
      <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div className="space-y-4">
          {SLIDERS.map((slider) => {
            const [min, max] = result?.limits?.[slider.key] ?? FALLBACK_LIMITS[slider.key];
            const raw = levers[slider.key as keyof Levers];
            const value = slider.key === 'no_show_pct' ? (raw ?? Math.round((noShowBase ?? 0) * 100)) : (raw as number);
            return (
              <div key={slider.key}>
                <div className="flex items-baseline justify-between">
                  <label htmlFor={`wi-${slider.key}`} className="flex items-center gap-1 text-xs font-medium text-ink-soft">
                    {slider.label}
                    <InfoHint text={slider.hint} />
                  </label>
                  <output htmlFor={`wi-${slider.key}`} className="text-sm font-semibold tabular text-brand-800">
                    {slider.key === 'no_show_pct' || slider.key === 'recovery_pct' ? `${value}${slider.unit}` : `${value > 0 ? '+' : ''}${value}${slider.unit}`}
                  </output>
                </div>
                <input
                  id={`wi-${slider.key}`}
                  type="range"
                  min={min}
                  max={slider.key === 'no_show_pct' ? 40 : max}
                  step={slider.step}
                  value={value}
                  onChange={(event) => set(slider.key, Number(event.target.value))}
                  className="mt-1 w-full accent-teal-700"
                />
              </div>
            );
          })}
          <div>
            <label htmlFor="wi-price" className="flex items-center gap-1 text-xs font-medium text-ink-soft">
              Цена визита, ₸ <InfoHint text="Допущение руководителя: в синтетических данных тарифов нет." />
            </label>
            <input
              id="wi-price"
              type="number"
              min={0}
              step={500}
              value={levers.price_per_visit}
              onChange={(event) => set('price_per_visit', Math.max(0, Number(event.target.value) || 0))}
              className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm tabular focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={() => setLevers(START)}>
            Сбросить сценарий
          </Button>
        </div>

        <div className="min-w-0">
          {loading && !result ? <Skeleton className="h-72" /> : null}
          {error ? <ErrorState message={error.message} code={error.code} compact onRetry={() => setLevers({ ...levers })} /> : null}
          {result ? (
            <div className="space-y-3">
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full min-w-[420px] text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-ink-faint">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Показатель</th>
                      <th className="px-3 py-2 text-right font-semibold">BEFORE</th>
                      <th className="px-3 py-2 text-right font-semibold">AFTER</th>
                      <th className="px-3 py-2 text-right font-semibold">Δ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft">
                    {ROWS.map((row) => {
                      const delta = row.delta?.(result.before, result.after);
                      return (
                        <tr key={row.label}>
                          <td className="px-3 py-1.5 text-ink-muted">{row.label}</td>
                          <td className="px-3 py-1.5 text-right tabular">{row.get(result.before)}</td>
                          <td className="px-3 py-1.5 text-right font-semibold tabular text-ink">{row.get(result.after)}</td>
                          <td className={cn('px-3 py-1.5 text-right font-medium tabular', delta?.good === true && 'text-emerald-700', delta?.good === false && 'text-rose-700', delta?.good == null && 'text-ink-muted')}>{delta?.text ?? ''}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {result.warnings.length > 0 ? (
                <ul className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[11.5px] leading-relaxed text-amber-900" role="status">
                  {result.warnings.map((warning) => (
                    <li key={warning}>• {warning}</li>
                  ))}
                </ul>
              ) : null}
              <details className="text-[11.5px] text-ink-muted">
                <summary className="cursor-pointer font-medium text-ink-soft">Допущения модели</summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {result.assumptions.map((assumption) => (
                    <li key={assumption}>{assumption}</li>
                  ))}
                </ul>
              </details>
            </div>
          ) : null}
        </div>
      </div>
    </SectionCard>
  );
}
