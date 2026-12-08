'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApi } from '@/lib/useApi';
import { useApp } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import { FiltersBar } from '@/components/filters-bar';
import { Badge, EmptyState, ErrorState, InfoHint, MetricCard, SectionCard, Segmented, Skeleton, cn } from '@/components/ui';
import type { AnomalyItem, AssistantInsight, HeatmapCell, HeatmapMode } from '@/core/intel';
import { dayMonthRu, formatMinutes } from '@/lib/time';

/**
 * Аналитика мощности: тепловая карта «день × час», отклонения (robust z-score) и лента
 * управленческих рекомендаций. Нагрузка и мощность — в одних единицах (врачебные минуты),
 * факт, план и прогноз разведены по режимам и никогда не смешиваются в одной ячейке.
 */

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const LEVEL_META: Record<HeatmapCell['level'], { label: string; cell: string; dot: string }> = {
  closed: { label: 'Не работает', cell: 'bg-slate-100 text-slate-300', dot: 'bg-slate-200' },
  underload: { label: 'Недозагрузка (< 55%)', cell: 'bg-sky-100 text-sky-900', dot: 'bg-sky-300' },
  normal: { label: 'Норма (55–85%)', cell: 'bg-teal-200 text-teal-950', dot: 'bg-teal-400' },
  high: { label: 'Риск перегрузки (85–100%)', cell: 'bg-amber-300 text-amber-950', dot: 'bg-amber-400' },
  deficit: { label: 'Дефицит мощности (≥ 100%)', cell: 'bg-rose-500 text-white', dot: 'bg-rose-500' },
};
const MODES: Array<{ value: HeatmapMode; label: string; hint: string }> = [
  { value: 'actual', label: 'Факт · 28 дней', hint: 'Что реально произошло: визиты «пришёл» ÷ смены' },
  { value: 'planned', label: 'План · 7 дней', hint: 'Что записано: плановые записи ÷ смены' },
  { value: 'forecast', label: 'Прогноз · 7 дней', hint: 'Что ожидается: прогноз спроса ÷ смены' },
];
const SEVERITY = {
  critical: { tone: 'danger', label: 'Критично', bar: 'border-l-rose-500' },
  warning: { tone: 'warning', label: 'Внимание', bar: 'border-l-amber-400' },
  info: { tone: 'info', label: 'К сведению', bar: 'border-l-sky-400' },
} as const;

const pct = (value: number | null) => (value === null ? '—' : `${Math.round(value * 100)}%`);

interface HeatmapData {
  mode: HeatmapMode;
  period: { from: string; to: string };
  source: string;
  unit: string;
  hours: number[];
  cells: HeatmapCell[];
  summary: { capacity_minutes: number; load_minutes: number; utilization: number | null; deficit_cells: number; high_cells: number; underload_cells: number; open_cells: number };
  peaks: HeatmapCell[];
  troughs: HeatmapCell[];
  notes: string[];
}

function Heatmap({ data }: { data: HeatmapData }) {
  const [active, setActive] = useState<HeatmapCell | null>(null);
  const byKey = useMemo(() => new Map(data.cells.map((cell) => [`${cell.weekday}:${cell.hour}`, cell])), [data.cells]);
  const shown = active ?? data.peaks[0] ?? null;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
      <div className="overflow-x-auto">
        <div className="min-w-[560px]" role="table" aria-label="Тепловая карта загрузки по дням недели и часам">
          <div className="grid gap-1" style={{ gridTemplateColumns: `44px repeat(${data.hours.length}, minmax(0, 1fr))` }} role="row">
            <span />
            {data.hours.map((hour) => (
              <span key={hour} className="text-center text-[10px] tabular text-ink-faint" role="columnheader">
                {String(hour).padStart(2, '0')}
              </span>
            ))}
          </div>
          {WEEKDAYS.map((name, index) => (
            <div key={name} className="mt-1 grid gap-1" style={{ gridTemplateColumns: `44px repeat(${data.hours.length}, minmax(0, 1fr))` }} role="row">
              <span className="flex items-center text-[11px] font-medium text-ink-muted" role="rowheader">
                {name}
              </span>
              {data.hours.map((hour) => {
                const cell = byKey.get(`${index + 1}:${hour}`);
                if (!cell) return <span key={hour} />;
                const meta = LEVEL_META[cell.level];
                const selected = active?.weekday === cell.weekday && active?.hour === cell.hour;
                return (
                  <button
                    key={hour}
                    type="button"
                    role="cell"
                    onMouseEnter={() => setActive(cell)}
                    onFocus={() => setActive(cell)}
                    onClick={() => setActive(cell)}
                    aria-label={`${name} ${hour}:00 — ${meta.label}, загрузка ${pct(cell.utilization)}, ${cell.load_minutes} из ${cell.capacity_minutes} мин`}
                    className={cn(
                      'flex h-8 items-center justify-center rounded text-[10px] font-semibold tabular transition-transform focus-visible:z-10 hover:scale-110',
                      meta.cell,
                      selected && 'ring-2 ring-brand-700 ring-offset-1',
                    )}
                  >
                    {cell.utilization === null ? '·' : Math.round(cell.utilization * 100)}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
          {(Object.keys(LEVEL_META) as Array<HeatmapCell['level']>).map((level) => (
            <li key={level} className="flex items-center gap-1.5 text-[11px] text-ink-muted">
              <span className={cn('h-2.5 w-2.5 rounded-sm', LEVEL_META[level].dot)} aria-hidden />
              {LEVEL_META[level].label}
            </li>
          ))}
        </ul>
      </div>
      <aside className="rounded-xl border border-line bg-slate-50 p-3" aria-live="polite">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">{active ? 'Выбранная ячейка' : 'Самый напряжённый час'}</p>
        {shown ? (
          <>
            <p className="mt-1 text-sm font-semibold text-ink">
              {WEEKDAYS[shown.weekday - 1]}, {String(shown.hour).padStart(2, '0')}:00–{String(shown.hour + 1).padStart(2, '0')}:00
            </p>
            <Badge tone={shown.level === 'deficit' ? 'danger' : shown.level === 'high' ? 'warning' : shown.level === 'underload' ? 'info' : 'success'} className="mt-1">
              {LEVEL_META[shown.level].label}
            </Badge>
            <dl className="mt-3 space-y-1.5 text-xs">
              <div className="flex justify-between"><dt className="text-ink-muted">Нагрузка</dt><dd className="font-medium tabular">{formatMinutes(shown.load_minutes)}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-muted">Мощность</dt><dd className="font-medium tabular">{formatMinutes(shown.capacity_minutes)}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-muted">Загрузка</dt><dd className="font-semibold tabular">{pct(shown.utilization)}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-muted">{shown.load_minutes > shown.capacity_minutes ? 'Дефицит' : 'Резерв'}</dt><dd className="font-medium tabular">{formatMinutes(Math.abs(shown.capacity_minutes - shown.load_minutes))}</dd></div>
            </dl>
          </>
        ) : (
          <p className="mt-1 text-xs text-ink-muted">Нет данных в выбранном срезе.</p>
        )}
        <p className="mt-3 border-t border-line pt-2 text-[10.5px] leading-relaxed text-ink-faint">{data.source}</p>
      </aside>
    </div>
  );
}

function AnomalyRow({ item, branchName }: { item: AnomalyItem; branchName: string }) {
  return (
    <li className="rounded-lg border border-line-soft p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={item.severity === 'critical' ? 'danger' : 'warning'}>{item.severity === 'critical' ? 'Критично' : 'Отклонение'}</Badge>
        <span className="text-xs font-semibold text-ink">{item.metric_label}</span>
        <span className="text-xs text-ink-muted">
          {item.specialty_name} · {branchName} · {dayMonthRu(item.date)}
        </span>
        <span className="ml-auto text-xs font-semibold tabular text-ink">{item.direction === 'up' ? '▲' : '▼'} z = {item.z ?? '—'}</span>
      </div>
      <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-muted">{item.justification}</p>
    </li>
  );
}

export default function IntelligencePage() {
  const { filters, meta } = useApp();
  const [mode, setMode] = useState<HeatmapMode>('planned');
  const params = { branch: filters.branch || undefined, specialty: filters.specialty || undefined };
  const deps = [filters.branch, filters.specialty];
  const heat = useApi<HeatmapData>('/intelligence/heatmap', { ...params, mode }, [...deps, mode]);
  const anomalies = useApi<any>('/intelligence/anomalies', params, deps);
  const feed = useApi<{ insights: AssistantInsight[]; note: string; horizon: { from: string; to: string } }>('/intelligence/assistant', params, deps);
  const branchName = (id: string) => meta?.branches.find((branch) => branch.branch_id === id)?.name ?? id;

  return (
    <div>
      <PageHeader
        title="Аналитика мощности"
        description="Где и когда не хватает или избыточна мощность: факт, план и прогноз в одних единицах — врачебных минутах. Отклонения подкреплены цифрами, рекомендации считаются правилами, а не языковой моделью."
        badge={<Badge tone="brand">Heatmap · robust z · лента действий</Badge>}
      />
      <FiltersBar showPeriod={false} />

      <div className="space-y-4">
        <SectionCard
          title="Что делать — лента рекомендаций"
          subtitle="Каждая карточка: проблема, данные, объяснение, действие, ожидаемый эффект и ограничения. Порядок: критичность, затем приоритет."
          action={<Badge tone="neutral">без LLM · по расчётам</Badge>}
        >
          {feed.loading && !feed.data ? <Skeleton className="h-40" /> : null}
          {feed.error && !feed.data ? <ErrorState message={feed.error.message} code={feed.error.code} onRetry={feed.refresh} compact /> : null}
          {feed.data && feed.data.insights.length === 0 ? (
            <EmptyState icon="✅" title="Отклонений не найдено" description="По выбранному срезу нет перегрузки, недозагрузки, всплесков отмен и неудовлетворённого спроса." />
          ) : null}
          {feed.data && feed.data.insights.length > 0 ? (
            <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {feed.data.insights.map((insight) => {
                const sev = SEVERITY[insight.severity];
                return (
                  <li key={insight.id} className={cn('min-w-0 rounded-xl border border-line border-l-4 bg-surface p-4', sev.bar)}>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="min-w-0 text-[13px] font-semibold leading-snug text-ink">{insight.title}</h3>
                      <Badge tone={sev.tone}>{sev.label}</Badge>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">{insight.problem}</p>
                    <dl className="mt-2 grid grid-cols-1 gap-1 rounded-lg bg-slate-50 p-2.5 [&>div]:min-w-0">
                      {insight.evidence.map((row) => (
                        <div key={row.label} className="flex justify-between gap-3 text-[11px]">
                          <dt className="min-w-0 truncate text-ink-muted">{row.label}</dt>
                          <dd className="shrink-0 text-right font-medium tabular text-ink">{row.value}</dd>
                        </div>
                      ))}
                    </dl>
                    <details className="mt-2 text-[11.5px] text-ink-muted">
                      <summary className="cursor-pointer font-medium text-ink-soft">Как посчитано · эффект · ограничения</summary>
                      <p className="mt-1 leading-relaxed">{insight.explanation}</p>
                      <p className="mt-1 leading-relaxed"><b className="text-ink-soft">Ожидаемый эффект:</b> {insight.expected_effect}</p>
                      <p className="mt-1 leading-relaxed"><b className="text-ink-soft">Ограничения:</b> {insight.constraints}</p>
                    </details>
                    <Link href={insight.action.href} className="mt-3 inline-flex items-center gap-1 rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-800">
                      {insight.action.label} →
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </SectionCard>

        <SectionCard
          title="Тепловая карта загрузки"
          subtitle="Число в ячейке — загрузка в %: нагрузка (мин) ÷ мощность смен (мин) для этого дня недели и часа."
          action={<Segmented ariaLabel="Режим карты" size="sm" options={MODES.map((m) => ({ value: m.value, label: m.label }))} value={mode} onChange={setMode} />}
        >
          <p className="mb-3 text-[11.5px] text-ink-muted">{MODES.find((m) => m.value === mode)?.hint}{heat.data ? ` · период ${heat.data.period.from} — ${heat.data.period.to}` : ''}</p>
          {heat.loading && !heat.data ? <Skeleton className="h-72" /> : null}
          {heat.error && !heat.data ? <ErrorState message={heat.error.message} code={heat.error.code} onRetry={heat.refresh} compact /> : null}
          {heat.data ? (
            <div className={cn('space-y-3', heat.refreshing && 'opacity-60 transition-opacity')}>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <MetricCard label="Загрузка среза" value={pct(heat.data.summary.utilization)} tone="brand" hint={`${formatMinutes(heat.data.summary.load_minutes)} из ${formatMinutes(heat.data.summary.capacity_minutes)}`} />
                <MetricCard label="Дефицит мощности" value={heat.data.summary.deficit_cells} unit="ячеек" tone={heat.data.summary.deficit_cells > 0 ? 'bad' : 'good'} hint="Нагрузка ≥ 100% мощности часа" />
                <MetricCard label="Риск перегрузки" value={heat.data.summary.high_cells} unit="ячеек" tone={heat.data.summary.high_cells > 0 ? 'warn' : 'good'} hint="Нагрузка 85–100%" />
                <MetricCard label="Недозагрузка" value={heat.data.summary.underload_cells} unit={`из ${heat.data.summary.open_cells}`} tone="neutral" hint="Нагрузка < 55%: резерв для листа ожидания" />
              </div>
              <Heatmap data={heat.data} />
              {heat.data.notes.map((note) => (
                <p key={note} className="text-[11px] text-ink-faint">{note}</p>
              ))}
            </div>
          ) : null}
        </SectionCard>

        <SectionCard
          id="anomalies"
          title="Отклонения: что изменилось и почему мы так считаем"
          subtitle="Robust z-score (медиана и MAD) устойчив к выбросам. День без записей не считается «нулевым спросом»."
          action={<InfoHint text="robust z = 0.6745 × (x − медиана) / MAD; аномалия при |z| ≥ 3.5. При MAD = 0 используется среднее абсолютное отклонение, при малой выборке вердикт не выносится." />}
        >
          {anomalies.loading && !anomalies.data ? <Skeleton className="h-56" /> : null}
          {anomalies.error && !anomalies.data ? <ErrorState message={anomalies.error.message} code={anomalies.error.code} onRetry={anomalies.refresh} compact /> : null}
          {anomalies.data ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <MetricCard label="Записей за 7 дней" value={anomalies.data.comparison.last_7.total} tone="brand" hint={`Прошлые 7 дней: ${anomalies.data.comparison.prev_7.total}${anomalies.data.comparison.visits_change === null ? '' : ` (${anomalies.data.comparison.visits_change >= 0 ? '+' : ''}${(anomalies.data.comparison.visits_change * 100).toFixed(1)}%)`}`} />
                <MetricCard label="Доля неявок" value={pct(anomalies.data.comparison.last_7.no_show_rate)} tone="neutral" hint={`Прошлые 7 дней: ${pct(anomalies.data.comparison.prev_7.no_show_rate)}`} />
                <MetricCard label="Доля отмен" value={pct(anomalies.data.comparison.last_7.cancellation_rate)} tone="neutral" hint={`Прошлые 7 дней: ${pct(anomalies.data.comparison.prev_7.cancellation_rate)}`} />
                <MetricCard label="Найдено отклонений" value={anomalies.data.total_anomalies} tone={anomalies.data.total_anomalies > 0 ? 'warn' : 'good'} hint={`Проверок: ${anomalies.data.diagnostics.evaluated}; пропущено из-за малой выборки: ${anomalies.data.diagnostics.insufficient}`} />
              </div>
              <div className="h-56 w-full" role="img" aria-label="Записей в день и скользящее среднее за 7 дней">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={anomalies.data.chart} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tickFormatter={(value: string) => value.slice(5)} tick={{ fontSize: 10, fill: '#64748b' }} interval={6} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                    <Tooltip formatter={(value: number, name: string) => [value, name === 'visits' ? 'Записей за день' : 'Среднее за 7 дней']} labelFormatter={(label: string) => `Дата: ${label}`} />
                    <Area type="monotone" dataKey="visits" stroke="#94a3b8" fill="#e2e8f0" fillOpacity={0.7} />
                    <Line type="monotone" dataKey="rolling_7d" stroke="#0f766e" strokeWidth={2} dot={false} connectNulls />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              {anomalies.data.anomalies.length === 0 ? (
                <EmptyState icon="✅" title="Аномалий не обнаружено" description="Все наблюдения укладываются в робастный коридор. Это нормальный результат, а не ошибка." />
              ) : (
                <ul className="space-y-2">
                  {anomalies.data.anomalies.slice(0, 12).map((item: AnomalyItem) => (
                    <AnomalyRow key={item.id} item={item} branchName={branchName(item.branch_id)} />
                  ))}
                </ul>
              )}
              <details className="text-[11.5px] text-ink-muted">
                <summary className="cursor-pointer font-medium text-ink-soft">Методика и защита от пограничных случаев</summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {anomalies.data.method.guards.map((guard: string) => (
                    <li key={guard}>{guard}</li>
                  ))}
                </ul>
              </details>
            </div>
          ) : null}
        </SectionCard>
      </div>
    </div>
  );
}
