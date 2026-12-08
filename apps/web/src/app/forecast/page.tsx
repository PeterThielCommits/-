'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useApi } from '@/lib/useApi';
import { useApp } from '@/components/providers';
import { FiltersBar } from '@/components/filters-bar';
import { PageHeader } from '@/components/page-header';
import { MetricCard } from '@/components/ui';
import { AccuracyChart, ForecastChart } from '@/components/charts';
import {
  Badge,
  BarList,
  Button,
  Card,
  EmptyState,
  ErrorState,
  InfoHint,
  SectionCard,
  Segmented,
  Skeleton,
  Stat,
  cn,
} from '@/components/ui';
import type { ForecastResponse } from '@/core/forecast';
import { formatDateRu } from '@/lib/time';
import { downloadCsv } from '@/lib/csv';

const WEEKDAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

export default function ForecastPage() {
  const { filters, pushToast } = useApp();
  const [group, setGroup] = useState<'branch' | 'specialty'>('branch');

  const { data, error, loading, refreshing, refresh } = useApi<ForecastResponse>(
    '/forecasts/demand',
    {
      branch: filters.branch || undefined,
      specialty: filters.specialty || undefined,
      group,
    },
    [filters.branch, filters.specialty, group],
  );

  const chartData = useMemo(() => {
    if (!data) return [];
    const history = data.history.map((point) => ({ date: point.date, actual: point.actual }));
    const future = data.forecast.map((point) => ({
      date: point.date,
      forecast: point.yhat,
      baseline: point.baseline,
      lower: point.lower,
      upper: point.upper,
    }));
    // The last historical day is repeated so the lines meet without a gap.
    return [...history, ...future];
  }, [data]);

  const accuracyData = useMemo(() => {
    if (!data || !data.metrics.selected) return [];
    const method = data.metrics.selected.method;
    return data.accuracy.by_date
      .filter((row) => typeof row[method] === 'number')
      .map((row) => ({
        date: String(row.date),
        actual: Number(row.actual),
        predicted: Number(row[method]),
        methodLabel: data.metrics.selected?.label ?? '',
      }));
  }, [data]);

  const exportCsv = () => {
    if (!data) return;
    downloadCsv(
      'medflow-forecast-7d.csv',
      data.forecast.map((point) => ({
        date: point.date,
        weekday: WEEKDAYS[point.weekday % 7],
        forecast: point.yhat,
        baseline: point.baseline,
        lower: point.lower,
        upper: point.upper,
        free_slots: point.free_slots,
        capacity_gap: point.capacity_gap,
      })),
    );
    pushToast({ tone: 'success', title: 'CSV выгружен', description: '7-дневный прогноз сохранён.' });
  };

  const deficitDays = data?.forecast.filter((point) => point.capacity_gap > 0) ?? [];

  return (
    <div>
      <PageHeader
        title="Прогноз спроса на 7 дней"
        description="Сколько визитов ожидать в каждый из следующих 7 дней по сети, филиалу и специальности — и хватит ли свободных слотов."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={refresh} loading={refreshing}>
              Обновить
            </Button>
            <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!data}>
              CSV
            </Button>
          </>
        }
      />

      <FiltersBar />

      {loading && !data ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-24 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <ErrorState message={error.message} code={error.code} onRetry={refresh} />
      ) : data ? (
        <>
          {data.warnings.length > 0 ? (
            <Card className="mb-4 border-amber-200 bg-amber-50/70 px-3 py-2">
              <p className="text-[11px] font-semibold text-amber-900">Ограничения расчёта</p>
              <ul className="mt-1 space-y-0.5 text-[11px] text-amber-900/90">
                {data.warnings.map((warning) => (
                  <li key={warning}>• {warning}</li>
                ))}
              </ul>
            </Card>
          ) : null}

          <div className="mb-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label="Прогноз на 7 дней"
              value={Math.round(data.totals.forecast).toLocaleString('ru-RU')}
              unit="визитов"
              hint="Сумма ожидаемых визитов по выбранному срезу за 7 календарных дней"
              trend={{
                label: `обычно за 7 дней: ${Math.round(data.totals.history_avg * 7)}`,
                direction: data.totals.forecast >= data.totals.history_avg * 7 ? 'up' : 'down',
              }}
              icon="📈"
            />
            <MetricCard
              label="Ошибка прогноза (WAPE)"
              value={data.metrics.selected ? `${(data.metrics.selected.wape * 100).toFixed(1)}%` : '—'}
              unit={data.metrics.selected ? `MAE ${data.metrics.selected.mae.toFixed(1)} визита` : undefined}
              hint="WAPE на 14-дневном отложенном бэктесте: чем ниже, тем точнее"
              tone={data.metrics.selected && data.metrics.selected.wape < 0.25 ? 'good' : 'warn'}
              icon="🎯"
            />
            <MetricCard
              label="Преимущество над baseline"
              value={data.metrics.improvement_pp !== null ? `−${data.metrics.improvement_pp.toFixed(0)} п.п.` : '—'}
              unit="меньше ошибки"
              hint={`Baseline: ${data.metrics.baseline?.label ?? 'скользящее среднее'} · WAPE ${data.metrics.baseline ? (data.metrics.baseline.wape * 100).toFixed(1) + '%' : '—'}`}
              tone={data.meta.beats_baseline ? 'good' : 'bad'}
              icon="⚖️"
            />
            <MetricCard
              label="Дни с дефицитом слотов"
              value={String(deficitDays.length)}
              unit="из 7"
              hint="Дни, когда спрос превышает число свободных слотов — нужен план мощностей"
              tone={deficitDays.length >= 3 ? 'bad' : deficitDays.length > 0 ? 'warn' : 'good'}
              icon="⚠️"
            />
          </div>

          <SectionCard
            title="Факт и прогноз"
            subtitle={`История — ${data.history.length} дней, прогноз — ${data.forecast.length} дней. Вертикальная граница — дата отсечки данных ${formatDateRu(data.meta.data_cutoff)}.`}
            action={<InfoHint text="Закрашенная область — 80% интервал неопределённости. Пунктир — baseline (сезонный наивный по дню недели), который модель обязана превзойти." />}
          >
            <ForecastChart data={chartData} height={320} />
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-ink-faint">
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-4 bg-ink" /> факт
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-4 bg-brand-600" /> прогноз
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-4 border-t border-dashed border-amber-500" /> baseline
              </span>
            </div>
          </SectionCard>

          <div className="mt-3 grid gap-3 xl:grid-cols-[1.15fr_1fr]">
            <SectionCard
              title="Детализация по дням"
              subtitle="Сколько визитов ждём и сколько свободных слотов есть — то, что нужно координатору для решения."
              action={
                <Link
                  href="/capacity"
                  className="text-[11px] font-medium text-brand-700 hover:underline"
                >
                  План мощностей →
                </Link>
              }
              contentClassName="px-0"
            >
              <div className="overflow-x-auto thin-scroll">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-ink-faint">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">Дата</th>
                      <th className="px-3 py-1.5 text-right font-medium">Прогноз</th>
                      <th className="px-3 py-1.5 text-right font-medium">Интервал</th>
                      <th className="px-3 py-1.5 text-right font-medium">Свободно слотов</th>
                      <th className="px-3 py-1.5 text-right font-medium">Дефицит</th>
                      <th className="px-3 py-1.5 font-medium">Вывод</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.forecast.map((point) => {
                      const isDeficit = point.capacity_gap > 0;
                      const closed = point.free_slots === 0;
                      return (
                        <tr key={point.date} className="border-t border-line-soft">
                          <td className="px-3 py-1.5">
                            <p className="text-ink">{formatDateRu(point.date)}</p>
                            <p className="text-[10px] text-ink-faint">{WEEKDAYS[point.weekday % 7]}</p>
                          </td>
                          <td className="px-3 py-1.5 text-right tabular font-medium text-ink">{point.yhat}</td>
                          <td className="px-3 py-1.5 text-right tabular text-[10px] text-ink-muted">
                            {point.lower}–{point.upper}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular text-ink-muted">{point.free_slots}</td>
                          <td className="px-3 py-1.5 text-right">
                            {closed ? (
                              <Badge tone="neutral">выходной</Badge>
                            ) : isDeficit ? (
                              <Badge tone="danger">+{Math.round(point.capacity_gap)}</Badge>
                            ) : (
                              <Badge tone="success">запас {Math.round(-point.capacity_gap)}</Badge>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-[10px] text-ink-muted">
                            {closed
                              ? 'Клиника не работает'
                              : isDeficit
                                ? 'Открыть доп. смену или перераспределить'
                                : 'Мощностей достаточно'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </SectionCard>

            <SectionCard
              title="Точность на отложенном отрезке"
              subtitle={`${formatDateRu(data.accuracy.from)} — ${formatDateRu(data.accuracy.to)}: сравнение прогноза и факта (данные не участвовали в обучении).`}
              action={<Badge tone="success">{data.meta.model_version}</Badge>}
            >
              {accuracyData.length > 0 ? (
                <AccuracyChart data={accuracyData} height={230} />
              ) : (
                <EmptyState
                  icon="📉"
                  title="Нет данных бэктеста"
                  description="Для выбранного среза недостаточно истории для честной оценки качества."
                />
              )}
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <Stat label="WAPE" value={data.metrics.selected ? `${(data.metrics.selected.wape * 100).toFixed(1)}%` : '—'} hint="взвешенная ошибка" />
                <Stat label="MAE" value={data.metrics.selected ? data.metrics.selected.mae.toFixed(1) : '—'} hint="визитов в день" />
                <Stat label="Точек бэктеста" value={String(data.accuracy.by_date.length)} hint="days × series" />
              </div>
            </SectionCard>
          </div>

          <SectionCard
            className="mt-3"
            title={`Прогноз по ${group === 'branch' ? 'филиалам' : 'специальностям'}`}
            subtitle="Где спрос сконцентрируется в ближайшие 7 дней — приоритет для распределения смен."
            action={
              <Segmented
                ariaLabel="Разрез прогноза"
                value={group}
                onChange={(value) => setGroup(value as 'branch' | 'specialty')}
                options={[
                  { value: 'branch', label: 'Филиалы' },
                  { value: 'specialty', label: 'Специальности' },
                ]}
              />
            }
          >
            <BarList
              items={data.breakdown.map((item) => ({
                label: item.label,
                value: Math.round(item.forecast_total),
                detail: `доля ${(item.share * 100).toFixed(1)}% · σ ${item.residual_std}`,
              }))}
              unit="визитов"
            />
          </SectionCard>

          <Card className="mt-3 bg-slate-50/70 px-3 py-2.5">
            <p className="text-[11px] font-semibold text-ink-soft">Как читать прогноз</p>
            <ul className="mt-1 space-y-1 text-[11px] leading-relaxed text-ink-muted">
              <li>
                • Метод: {data.meta.method_label}. Он выбран по WAPE на 14-дневном бэктесте среди baseline
                (скользящее среднее) и градиентного бустинга.
              </li>
              <li>
                • Интервал {`[нижняя, верхняя]`} — 80% доверительный интервал по остаткам модели; фактическое значение
                примерно в одном случае из пяти выйдет за его пределы. Это не гарантия.
              </li>
              <li>
                • Воскресенье — нерабочий день сети, прогноз принудительно 0. Дни с нулевыми мощностями отмечены как
                «выходной», а не как «нет спроса».
              </li>
              <li>
                • Прогноз — вход для решения, а не приказ: смены и слоты меняет человек (см. «Мощности» и
                «Рекомендации»).
              </li>
            </ul>
          </Card>
        </>
      ) : null}
    </div>
  );
}
