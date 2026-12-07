'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useApi } from '@/lib/useApi';
import { apiPost } from '@/lib/client';
import { useApp } from '@/components/providers';
import { FiltersBar } from '@/components/filters-bar';
import { PageHeader } from '@/components/page-header';
import { KpiCard } from '@/components/kpi-card';
import { LoadTrendChart, SpecialtyBars } from '@/components/charts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  InfoHint,
  PrintButton,
  ProgressBar,
  SectionCard,
  SkeletonCard,
  cn,
} from '@/components/ui';
import type { DashboardResponse } from '@/core/dashboard';
import { SPECIALTY_LABELS } from '@/core/config';
import { dayMonthWeekdayRu, formatDateRu, formatMinutes } from '@/lib/time';
import { downloadCsv } from '@/lib/csv';

const PRIORITY_STYLES = {
  high: 'border-rose-200 bg-rose-50/70',
  medium: 'border-amber-200 bg-amber-50/70',
  low: 'border-slate-200 bg-slate-50',
} as const;

const PRIORITY_LABELS = { high: 'Приоритет 1', medium: 'Приоритет 2', low: 'Наблюдение' } as const;

export default function OverviewPage() {
  const { filters, meta, pushToast, role, canDo } = useApp();
  const [generating, setGenerating] = useState(false);

  const { data, error, loading, refreshing, refresh } = useApi<DashboardResponse>(
    '/dashboard/summary',
    {
      branch: filters.branch || undefined,
      specialty: filters.specialty || undefined,
      from: filters.from || undefined,
      to: filters.to || undefined,
    },
    [filters.branch, filters.specialty, filters.from, filters.to],
  );

  const generate = async () => {
    setGenerating(true);
    try {
      const result = await apiPost<{ created: number; scanned: { slots: number; waitlist: number } }>(
        '/recommendations/generate',
        { branch: filters.branch || null, specialty: filters.specialty || null, limit: 12 },
      );
      pushToast({
        tone: 'success',
        title: `Сформировано ${result.created} предложений`,
        description: `Просканировано ${result.scanned.slots} слотов и ${result.scanned.waitlist} заявок листа ожидания.`,
      });
      refresh();
    } catch (caught) {
      pushToast({
        tone: 'error',
        title: 'Не удалось сформировать рекомендации',
        description: caught instanceof Error ? caught.message : 'Неизвестная ошибка',
      });
    } finally {
      setGenerating(false);
    }
  };

  const exportBranches = () => {
    if (!data) return;
    downloadCsv(
      `medflow-branches-${filters.from}_${filters.to}.csv`,
      data.branches.map((branch) => ({
        branch_id: branch.grp,
        name: meta?.branches.find((item) => item.branch_id === branch.grp)?.name ?? branch.grp,
        appointments: branch.total,
        attended: branch.attended,
        no_show: branch.no_show,
        cancelled: branch.cancelled,
        no_show_rate: branch.no_show_rate,
        utilization: branch.utilization,
        available_minutes: branch.available_minutes,
      })),
    );
    pushToast({ tone: 'success', title: 'CSV выгружен', description: 'Сравнение филиалов сохранено на устройство.' });
  };

  return (
    <div>
      <PageHeader
        title="Операционный обзор сети"
        description="Единый пульт: прогноз неявок, загрузка врачей и кабинетов, свободные слоты и готовые действия. Все показатели считаются из базы за выбранный период."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={refresh} loading={refreshing}>
              Обновить
            </Button>
            <Button variant="secondary" size="sm" onClick={exportBranches} disabled={!data}>
              CSV
            </Button>
            <PrintButton />
            <Button
              variant="primary"
              size="sm"
              onClick={generate}
              loading={generating}
              disabled={!canDo('view.recommendations')}
              title={canDo('view.recommendations') ? 'Найти пары «свободный слот ↔ лист ожидания»' : 'Недостаточно прав'}
            >
              Сформировать рекомендации
            </Button>
          </>
        }
      />

      <FiltersBar />

      {loading && !data ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <SkeletonCard key={index} rows={2} />
            ))}
          </div>
          <SkeletonCard rows={6} />
        </div>
      ) : error && !data ? (
        <ErrorState message={error.message} code={error.code} onRetry={refresh} />
      ) : data ? (
        <div className="space-y-4">
          {data.warnings.length > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              {data.warnings.map((warning) => (
                <p key={warning}>• {warning}</p>
              ))}
            </div>
          ) : null}

          {/* ------------------------------------------------------------- brief ---- */}
          <section aria-label="Сводка дня">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Сводка для руководителя</h2>
              <span className="text-[10px] text-ink-faint">автоматически, по правилам платформы</span>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {data.brief.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  className={cn(
                    'group rounded-xl border p-3 transition-shadow hover:shadow-card',
                    PRIORITY_STYLES[item.priority],
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={item.priority === 'high' ? 'danger' : item.priority === 'medium' ? 'warning' : 'neutral'}>
                      {PRIORITY_LABELS[item.priority]}
                    </Badge>
                    <span className="text-[10px] font-medium text-ink-muted">{item.metric}</span>
                  </div>
                  <p className="mt-2 text-sm font-semibold leading-snug text-ink group-hover:underline">
                    {item.headline}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">{item.detail}</p>
                </Link>
              ))}
            </div>
          </section>

          {/* -------------------------------------------------------------- KPIs ---- */}
          <section aria-label="Ключевые показатели">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {data.kpis.map((kpi) => (
                <KpiCard key={kpi.key} kpi={kpi} loading={refreshing} />
              ))}
            </div>
          </section>

          {/* --------------------------------------------------- trend + alerts ---- */}
          <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
            <SectionCard
              title="Динамика записей и неявок"
              subtitle={`Факт из базы · ${filters.from} — ${filters.to} · источник: appointments`}
              action={<Badge tone="neutral">Азия/Алматы UTC+5</Badge>}
            >
              {data.daily.length === 0 ? (
                <EmptyState title="Нет записей за период" description="Измените фильтр периода или филиала." />
              ) : (
                <LoadTrendChart data={data.daily} />
              )}
            </SectionCard>

            <SectionCard
              title="Требуют внимания"
              subtitle="Автоматические триггеры по данным и модели"
              action={<Badge tone={data.alerts.length > 0 ? 'warning' : 'success'}>{data.alerts.length}</Badge>}
            >
              {data.alerts.length === 0 ? (
                <EmptyState icon="✅" title="Отклонений не найдено" description="Нагрузка и риски в пределах нормы." />
              ) : (
                <ul className="space-y-2">
                  {data.alerts.map((alert) => (
                    <li key={alert.id} className="rounded-lg border border-line p-2.5">
                      <div className="flex items-center gap-2">
                        <Badge
                          tone={alert.severity === 'critical' ? 'danger' : alert.severity === 'warning' ? 'warning' : 'info'}
                          dot={
                            alert.severity === 'critical'
                              ? 'bg-rose-500'
                              : alert.severity === 'warning'
                                ? 'bg-amber-500'
                                : 'bg-blue-500'
                          }
                        >
                          {alert.severity === 'critical' ? 'Критично' : alert.severity === 'warning' ? 'Внимание' : 'Инфо'}
                        </Badge>
                        <p className="text-xs font-semibold text-ink">{alert.title}</p>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">{alert.description}</p>
                      {alert.href ? (
                        <Link href={alert.href} className="mt-1 inline-block text-[11px] font-medium text-brand-700 hover:underline">
                          {alert.action_label ?? 'Перейти'} →
                        </Link>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>

          {/* ---------------------------------------------------- risk overview ---- */}
          <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
            <SectionCard
              title="Риск неявок на 7 дней"
              subtitle="Модель no-show · только будущие записи · вероятностный прогноз"
              action={
                <Link href="/appointments?risk=high&scope=upcoming" className="text-[11px] font-medium text-brand-700 hover:underline">
                  Все записи →
                </Link>
              }
            >
              {!data.risk_overview.model_available ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <p className="font-medium">Прогноз недоступен</p>
                  <p className="mt-1 text-[11px] leading-relaxed">
                    ML-модуль отключён или модель не загружена. Интерфейс продолжает работать на фактических данных —
                    вероятности не подменяются случайными числами.
                  </p>
                  <Link href="/model" className="mt-1 inline-block text-[11px] font-medium underline">
                    Проверить статус модели →
                  </Link>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: 'Высокий', value: data.risk_overview.high, tone: 'text-rose-700', bg: 'bg-rose-50 border-rose-200' },
                      { label: 'Средний', value: data.risk_overview.medium, tone: 'text-amber-700', bg: 'bg-amber-50 border-amber-200' },
                      { label: 'Низкий', value: data.risk_overview.low, tone: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200' },
                    ].map((bucket) => (
                      <div key={bucket.label} className={cn('rounded-lg border p-2 text-center', bucket.bg)}>
                        <p className="text-[10px] uppercase tracking-wide text-ink-muted">{bucket.label} риск</p>
                        <p className={cn('text-lg font-semibold tabular', bucket.tone)}>{bucket.value}</p>
                      </div>
                    ))}
                  </div>
                  <dl className="space-y-1 text-[11px] text-ink-muted">
                    <div className="flex justify-between gap-2">
                      <dt>Минут под риском неявки</dt>
                      <dd className="font-medium text-ink">{formatMinutes(data.risk_overview.high_risk_minutes)}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Потенциал возврата (оценка 25%)</dt>
                      <dd className="font-medium text-emerald-700">{formatMinutes(data.risk_overview.potential_recoverable_minutes)}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>
                        Доля неподтверждённых записей <InfoHint text="Записи, где пациент не подтвердил время; главный сигнал для обзвона" />
                      </dt>
                      <dd className="font-medium text-ink">
                        {data.risk_overview.unconfirmed_share === null
                          ? '—'
                          : `${Math.round(data.risk_overview.unconfirmed_share * 100)}%`}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Оценено записей</dt>
                      <dd className="font-medium text-ink">{data.risk_overview.scanned}</dd>
                    </div>
                  </dl>
                  <Link
                    href="/outreach"
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-brand-700 hover:bg-brand-50"
                  >
                    Открыть список обзвона →
                  </Link>
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="Ближайшие 7 дней"
              subtitle="Загрузка, свободные слоты и риск неявки по дням"
              action={<Link href="/capacity" className="text-[11px] font-medium text-brand-700 hover:underline">Мощность →</Link>}
            >
              <div className="overflow-x-auto thin-scroll">
                <table className="w-full text-left text-[11px]">
                  <thead className="text-ink-faint">
                    <tr>
                      <th className="pb-1 font-medium">День</th>
                      <th className="pb-1 font-medium">Загрузка</th>
                      <th className="pb-1 text-right font-medium">Свободно</th>
                      <th className="pb-1 text-right font-medium">Риск</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.upcoming.map((day) => (
                      <tr key={day.date} className="border-t border-line-soft">
                        <td className="py-1.5">
                          <span className="font-medium text-ink">{dayMonthWeekdayRu(day.date)}</span>
                        </td>
                        <td className="py-1.5 pr-2">
                          <div className="flex items-center gap-1.5">
                            <ProgressBar
                              value={day.utilization}
                              className="w-14"
                              tone={
                                day.status === 'overload'
                                  ? 'danger'
                                  : day.status === 'tight'
                                    ? 'warning'
                                    : day.status === 'underload'
                                      ? 'neutral'
                                      : 'brand'
                              }
                            />
                            <span className="tabular text-ink-soft">
                              {day.utilization === null ? '—' : `${Math.round(day.utilization * 100)}%`}
                            </span>
                          </div>
                        </td>
                        <td className="py-1.5 text-right tabular text-ink-soft">
                          {day.free_slot_count} · {formatMinutes(day.free_slot_minutes)}
                        </td>
                        <td className="py-1.5 text-right">
                          {data.risk_overview.model_available ? (
                            <span
                              className={cn(
                                'tabular font-medium',
                                day.high_risk > 0 ? 'text-rose-700' : 'text-ink-muted',
                              )}
                              title={`${day.high_risk} записей с высоким риском, ${day.unconfirmed} неподтверждённых`}
                            >
                              {day.high_risk > 0 ? `▲ ${day.high_risk}` : '—'}
                            </span>
                          ) : (
                            <span className="text-ink-faint">н/д</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-ink-faint">
                «Свободно» — незанятые слоты (занятые + свободные = опубликованные). Риск — число записей с
                вероятностью неявки ≥ 40%.
              </p>
            </SectionCard>
          </div>

          {/* ------------------------------------------------------- branches ------ */}
          <div className="grid gap-4 xl:grid-cols-[1.3fr_1fr]">
            <SectionCard
              title="Сравнение филиалов"
              subtitle={`Период ${formatDateRu(filters.from)} — ${formatDateRu(filters.to)} · числитель / знаменатель в подсказке`}
              action={<Button variant="ghost" size="sm" onClick={exportBranches}>CSV</Button>}
            >
              {data.branches.length === 0 ? (
                <EmptyState title="Нет данных по филиалам" description="Выберите другой период или снимите фильтр." />
              ) : (
                <div className="overflow-x-auto thin-scroll">
                  <table className="w-full text-left text-xs">
                    <thead className="text-[10px] uppercase tracking-wide text-ink-faint">
                      <tr>
                        <th className="pb-2 font-medium">Филиал</th>
                        <th className="pb-2 text-right font-medium">Записи</th>
                        <th className="pb-2 text-right font-medium">Неявки</th>
                        <th className="pb-2 text-right font-medium">Загрузка</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.branches.map((branch) => (
                        <tr key={branch.grp} className="border-t border-line-soft">
                          <td className="py-2">
                            <p className="font-medium text-ink">
                              {meta?.branches.find((item) => item.branch_id === branch.grp)?.name ?? branch.grp}
                            </p>
                            <p className="text-[10px] text-ink-faint">
                              {meta?.branches.find((item) => item.branch_id === branch.grp)?.city}
                            </p>
                          </td>
                          <td className="py-2 text-right tabular text-ink-soft">{branch.total}</td>
                          <td className="py-2 text-right">
                            <span className="tabular text-ink-soft">
                              {branch.no_show}
                              <span className="text-ink-faint">
                                {' '}
                                ({branch.no_show_rate === null ? '—' : `${Math.round(branch.no_show_rate * 100)}%`})
                              </span>
                            </span>
                          </td>
                          <td className="py-2 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <ProgressBar
                                value={branch.utilization}
                                className="w-16"
                                tone={(branch.utilization ?? 0) >= 0.85 ? 'warning' : 'brand'}
                              />
                              <span className="tabular text-ink-soft">
                                {branch.utilization === null ? '—' : `${Math.round(branch.utilization * 100)}%`}
                              </span>
                            </div>
                            <p className="text-[10px] text-ink-faint">
                              {branch.booked_minutes} / {branch.available_minutes} мин
                            </p>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="Специальности: загрузка и неявки"
              subtitle="Где теряется доступность — по данным периода"
            >
              {data.specialties.length === 0 ? (
                <EmptyState title="Нет данных" />
              ) : (
                <SpecialtyBars
                  data={data.specialties.map((item) => ({
                    label: SPECIALTY_LABELS[item.grp]?.ru ?? item.grp,
                    utilization: item.utilization,
                    noShowRate: item.no_show_rate,
                  }))}
                />
              )}
            </SectionCard>
          </div>

          {/* ------------------------------------------------------------ footer --- */}
          <Card className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="text-[11px] leading-relaxed text-ink-muted">
              <span className="font-medium text-ink">Как читать обзор:</span> KPI считаются напрямую из записей и смен;
              риск — из модели no-show ({role === 'tech_admin' ? 'технический доступ' : 'см. «Статус модели»'}).
              Рекомендации формируются только по свободным слотам и активному листу ожидания.
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/recommendations">
                <Button variant="secondary" size="sm">Рекомендации</Button>
              </Link>
              <Link href="/forecast">
                <Button variant="secondary" size="sm">Прогноз на 7 дней</Button>
              </Link>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
