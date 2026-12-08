'use client';

import Link from 'next/link';
import { useApi } from '@/lib/useApi';
import { useApp } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import { FiltersBar } from '@/components/filters-bar';
import {
  Badge,
  Button,
  InfoHint,
  ErrorState,
  MetricCard,
  PrintButton,
  SectionCard,
  Skeleton,
  cn,
} from '@/components/ui';
import type { ShiftPlan } from '@/core/plan';
import { dayMonthWeekdayRu, formatMinutes } from '@/lib/time';
import { downloadCsv } from '@/lib/csv';

/**
 * План смен — ответ на вопрос «где именно не хватит мощности на следующей неделе».
 *
 * Экран намеренно разделяет две оси дефицита:
 *   • минуты врачей — сколько часов приёма требует прогноз;
 *   • свободные слоты — сколько окон реально открыто под запись.
 * На демо-данных видно типичную картину: часов хватает, а окон под запись — нет.
 */

const STATUS_META = {
  deficit: { tone: 'danger', label: 'Дефицит' },
  tight: { tone: 'warning', label: 'На грани' },
  ok: { tone: 'success', label: 'В норме' },
} as const;

export default function PlanPage() {
  const { filters, pushToast } = useApp();
  const { data, error, loading, refreshing, refresh } = useApi<ShiftPlan>(
    '/plan/capacity',
    {
      branch: filters.branch || undefined,
      specialty: filters.specialty || undefined,
    },
    [filters.branch, filters.specialty],
  );

  const exportPlan = () => {
    if (!data) return;
    downloadCsv(`medflow-shift-plan_${data.meta.from}_${data.meta.to}.csv`, [
      { День: 'ИТОГО', Визитов: data.summary.demand_visits, 'Свободных слотов': data.summary.free_slots },
      ...data.days.map((day) => ({
        День: day.date,
        Визитов: day.visits,
        'Свободных слотов': day.free_slots,
        'Дефицит слотов': day.slot_gap,
        'Спрос, мин': day.demand_minutes,
        'Мощность, мин': day.available_minutes,
        'Дефицит минут': Math.max(0, day.gap_minutes),
        Статус: STATUS_META[day.status].label,
      })),
    ]);
    pushToast({ tone: 'success', title: 'План выгружен', description: 'CSV с мощностью по дням сохранён.' });
  };

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title="План смен"
          description="Прогноз спроса в минутах против реальной мощности: где не хватит смен, где не открыты окна под запись и сколько ещё пациентов из листа ожидания можно принять."
          badge={<Badge tone="brand">7 дней · план мощности</Badge>}
          actions={
            <>
              <Button variant="secondary" size="sm" onClick={refresh} loading={refreshing}>
                Обновить
              </Button>
              <Button variant="secondary" size="sm" onClick={exportPlan} disabled={!data}>
                CSV плана
              </Button>
              <PrintButton />
            </>
          }
        />
        <FiltersBar showPeriod={false} />
      </div>

      {loading && !data ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : null}

      {error && !data ? <ErrorState message={error.message} code={error.code} onRetry={refresh} /> : null}

      {data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricCard
              label="Дефицит слотов"
              value={data.summary.slot_gap}
              unit="визитов"
              tone={data.summary.slot_gap > 0 ? 'bad' : 'good'}
              hint={`Свободных окон: ${data.summary.free_slots} на ${data.summary.demand_visits} прогнозных визитов`}
              bar={{
                value:
                  data.summary.demand_visits > 0
                    ? Math.round((data.summary.free_slots / data.summary.demand_visits) * 100)
                    : 0,
                label: 'покрытие слотами',
              }}
            />
            <MetricCard
              label="Дней с дефицитом"
              value={`${data.summary.slot_deficit_days}/${data.meta.days}`}
              tone={data.summary.slot_deficit_days > 0 ? 'warn' : 'good'}
              hint={`Смен к добавлению: ${data.summary.extra_shifts}`}
            />
            <MetricCard
              label="Запас минут врачей"
              value={formatMinutes(Math.abs(data.summary.gap_minutes))}
              tone={data.summary.gap_minutes >= 0 ? 'warn' : 'good'}
              hint={
                data.summary.gap_minutes >= 0
                  ? 'Спрос превышает мощность — нужны смены'
                  : 'Мощности больше, чем требует прогноз'
              }
            />
            <MetricCard
              label="Лист ожидания"
              value={data.summary.waitlist_fillable}
              unit={`из ${data.summary.waitlist_active}`}
              tone={data.summary.waitlist_fillable > 0 ? 'brand' : 'neutral'}
              hint="Пациентов можно принять в свободные окна недели"
            />
          </div>

          {data.warnings.length > 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
              <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                Что требует решения
                <InfoHint text="Предупреждения сформированы из чисел плана, а не заданы вручную." />
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11.5px] leading-relaxed text-amber-900">
                {data.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <SectionCard
            title="Мощность по дням"
            subtitle={`${data.meta.from} — ${data.meta.to} · средняя длительность визита ${data.meta.avg_duration_minutes} мин`}
            action={<span className="text-[10px] text-ink-faint">{data.meta.forecast_method}</span>}
            contentClassName="overflow-x-auto p-0"
          >
            <table className="w-full min-w-[880px] text-left text-[11.5px]">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-ink-faint">
                <tr>
                  <th className="px-4 py-2 font-semibold">День</th>
                  <th className="px-3 py-2 text-right font-semibold">Прогноз</th>
                  <th className="px-3 py-2 text-right font-semibold">Свободных слотов</th>
                  <th className="px-3 py-2 text-right font-semibold">Дефицит слотов</th>
                  <th className="px-3 py-2 text-right font-semibold">Спрос, мин</th>
                  <th className="px-3 py-2 text-right font-semibold">Мощность, мин</th>
                  <th className="px-3 py-2 text-right font-semibold">Загрузка</th>
                  <th className="px-3 py-2 text-right font-semibold">Смен</th>
                  <th className="px-4 py-2 text-right font-semibold">Статус</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {data.days.map((day) => {
                  const meta = STATUS_META[day.status];
                  return (
                    <tr key={day.date} className={cn(day.status === 'deficit' && 'bg-rose-50/40')}>
                      <td className="px-4 py-2 font-medium text-ink">{dayMonthWeekdayRu(day.date)}</td>
                      <td className="px-3 py-2 text-right tabular text-ink">{day.visits}</td>
                      <td className="px-3 py-2 text-right tabular text-ink-muted">{day.free_slots}</td>
                      <td
                        className={cn(
                          'px-3 py-2 text-right font-semibold tabular',
                          day.slot_gap > 0 ? 'text-rose-700' : 'text-emerald-700',
                        )}
                      >
                        {day.slot_gap > 0 ? `−${day.slot_gap}` : '0'}
                      </td>
                      <td className="px-3 py-2 text-right tabular text-ink-muted">{day.demand_minutes}</td>
                      <td className="px-3 py-2 text-right tabular text-ink-muted">{day.available_minutes}</td>
                      <td className="px-3 py-2 text-right tabular text-ink-muted">
                        {day.utilization === null ? '—' : `${Math.round(day.utilization * 100)} %`}
                      </td>
                      <td className="px-3 py-2 text-right tabular text-ink-muted">{day.shifts_needed || '—'}</td>
                      <td className="px-4 py-2 text-right">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </SectionCard>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
            <SectionCard
              className="lg:col-span-3"
              title="Где не хватает мощности"
              subtitle="Спрос в минутах против доступных смен — по специальностям"
              contentClassName="overflow-x-auto p-0"
            >
              <table className="w-full min-w-[520px] text-left text-[11.5px]">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-ink-faint">
                  <tr>
                    <th className="px-4 py-2 font-semibold">Специальность</th>
                    <th className="px-3 py-2 text-right font-semibold">Визитов</th>
                    <th className="px-3 py-2 text-right font-semibold">Мин/визит</th>
                    <th className="px-3 py-2 text-right font-semibold">Спрос, мин</th>
                    <th className="px-3 py-2 text-right font-semibold">Мощность, мин</th>
                    <th className="px-4 py-2 text-right font-semibold">Запас</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {data.specialties.map((row) => (
                    <tr key={row.specialty}>
                      <td className="px-4 py-2 font-medium text-ink">{row.specialty_name}</td>
                      <td className="px-3 py-2 text-right tabular text-ink-muted">{row.visits}</td>
                      <td className="px-3 py-2 text-right tabular text-ink-muted">{row.avg_duration_minutes}</td>
                      <td className="px-3 py-2 text-right tabular text-ink-muted">{row.demand_minutes}</td>
                      <td className="px-3 py-2 text-right tabular text-ink-muted">{row.capacity_minutes}</td>
                      <td
                        className={cn(
                          'px-4 py-2 text-right font-semibold tabular',
                          row.gap_minutes > 0 ? 'text-rose-700' : 'text-emerald-700',
                        )}
                      >
                        {row.gap_minutes > 0 ? `−${row.gap_minutes}` : `+${Math.abs(row.gap_minutes)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </SectionCard>

            <div className="space-y-4 lg:col-span-2">
              <SectionCard title="Допущения расчёта">
                <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-ink-muted">
                  {data.assumptions.slice(0, 4).map((assumption) => (
                    <li key={assumption}>{assumption}</li>
                  ))}
                </ul>
              </SectionCard>
              <SectionCard title="Ограничения">
                <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-ink-muted">
                  {data.limitations.slice(0, 3).map((limitation) => (
                    <li key={limitation}>{limitation}</li>
                  ))}
                </ul>
              </SectionCard>
              <div className="flex flex-wrap gap-2">
                <Link
                  href="/capacity"
                  className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink-soft hover:bg-slate-50"
                >
                  Свободные окна →
                </Link>
                <Link
                  href="/simulator"
                  className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink-soft hover:bg-slate-50"
                >
                  Проверить сценарий →
                </Link>
                <Link
                  href="/recommendations"
                  className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink-soft hover:bg-slate-50"
                >
                  Закрыть лист ожидания →
                </Link>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
