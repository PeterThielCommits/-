'use client';

import Link from 'next/link';
import { useApi } from '@/lib/useApi';
import { useApp } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import { FiltersBar } from '@/components/filters-bar';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  InfoHint,
  PrintButton,
  SectionCard,
  Skeleton,
  cn,
} from '@/components/ui';
import type { WeeklyReport } from '@/core/report';
import { dayMonthWeekdayRu, formatDateRu, formatMinutes } from '@/lib/time';
import { downloadCsv } from '@/lib/csv';

/**
 * Отчёт недели — печатная версия для руководителя.
 *
 * Один экран = один A4-лист: кнопка «Печать / PDF» использует печать браузера, поэтому отчёт
 * остаётся векторным, без серверного рендерера и без внешних зависимостей. Все цифры — те же,
 * что на дашбордах, потому что отчёт собирается из тех же источников.
 */

const PRIORITY_TONE = {
  high: 'danger',
  medium: 'warning',
  low: 'neutral',
} as const;

export default function ReportPage() {
  const { filters, meta, pushToast } = useApp();
  const { data, error, loading, refreshing, refresh } = useApi<WeeklyReport>(
    '/report/weekly',
    {
      branch: filters.branch || undefined,
      specialty: filters.specialty || undefined,
    },
    [filters.branch, filters.specialty],
  );

  const exportReport = () => {
    if (!data) return;
    downloadCsv(`medflow-report-${data.meta.period.from}_${data.meta.period.to}.csv`, [
      { Показатель: 'Период', Значение: data.meta.period.label },
      { Показатель: 'Срез', Значение: data.meta.prepared_for },
      ...data.headline.map((item) => ({ Показатель: item.label, Значение: `${item.value} (${item.hint})` })),
      { Показатель: 'Неявки, %', Значение: data.week.no_show_rate === null ? '—' : Math.round(data.week.no_show_rate * 100) },
      { Показатель: 'Загрузка врачей, %', Значение: data.week.utilization === null ? '—' : Math.round(data.week.utilization * 100) },
      { Показатель: 'Прогноз на 7 дней, визитов', Значение: data.forecast.total_visits },
      { Показатель: 'WAPE выбранной модели', Значение: data.forecast.wape_selected === null ? '—' : data.forecast.wape_selected },
      { Показатель: 'Решений подтверждено', Значение: data.decisions.accepted },
      { Показатель: 'Качество данных', Значение: `${data.quality.passed}/${data.quality.total}` },
    ]);
    pushToast({ tone: 'success', title: 'Отчёт выгружен', description: 'CSV с показателями недели сохранён.' });
  };

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title="Отчёт недели"
          description="Одностраничная сводка для руководителя: поток, риск неявок, прогноз спроса, решения и качество данных. Кнопка «Печать / PDF» отдаёт чистый A4 без интерфейса."
          badge={<Badge tone="brand">Для руководителя</Badge>}
          actions={
            <>
              <Button variant="secondary" size="sm" onClick={refresh} loading={refreshing}>
                Обновить
              </Button>
              <Button variant="secondary" size="sm" onClick={exportReport} disabled={!data}>
                CSV показателей
              </Button>
              <PrintButton />
            </>
          }
        />
        <FiltersBar showPeriod={false} />
      </div>

      {loading && !data ? (
        <div className="space-y-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
        </div>
      ) : null}

      {error && !data ? (
        <ErrorState message={error.message} code={error.code} onRetry={refresh} />
      ) : null}

      {data ? (
        <article className="mx-auto max-w-[980px] space-y-4 print:max-w-none print:space-y-3">
          <header className="rounded-xl border border-line bg-surface px-5 py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-brand-700">
                  MEDFLOW INTELLIGENCE · операционный контур
                </p>
                <h2 className="mt-1 text-xl font-semibold tracking-tight text-ink">{data.meta.title}</h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {data.meta.subtitle} · {data.meta.period.label} · {data.meta.prepared_for}
                </p>
              </div>
              <div className="text-right text-[10.5px] leading-relaxed text-ink-muted">
                <p>Сформирован: {formatDateRu(data.meta.generated_at)}</p>
                <p>Демо-срез: {formatDateRu(data.meta.demo_now)}</p>
                <p className="font-mono text-[10px]">{data.meta.dataset_version}</p>
                <Badge tone={data.meta.ml_enabled ? 'success' : 'warning'} className="mt-1">
                  ML {data.meta.ml_enabled ? 'активна' : 'отключена'}
                </Badge>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {data.headline.map((item) => (
                <div key={item.label} className="rounded-lg border border-line bg-slate-50/60 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wide text-ink-faint">{item.label}</p>
                  <p className="mt-0.5 text-xl font-semibold tabular text-ink">{item.value}</p>
                  <p className="mt-0.5 text-[10px] leading-snug text-ink-muted">{item.hint}</p>
                </div>
              ))}
            </div>
          </header>

          <Card className="px-5 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">Главное за неделю</p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-ink">{data.summary_text}</p>
          </Card>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 print:grid-cols-2">
            <SectionCard title="Поток за неделю" subtitle={`${data.meta.period.from} — ${data.meta.period.to}`}>
              <dl className="space-y-1.5 text-[11.5px]">
                {[
                  ['Записей всего', data.week.appointments],
                  ['Пришли', data.week.attended],
                  ['Не пришли', data.week.no_show],
                  ['Отменены', data.week.cancelled],
                  [
                    'Доля неявок',
                    data.week.no_show_rate === null ? '—' : `${Math.round(data.week.no_show_rate * 100)} %`,
                  ],
                  [
                    'Загрузка врачей',
                    data.week.utilization === null ? '—' : `${Math.round(data.week.utilization * 100)} %`,
                  ],
                  ['Занято / доступно', `${formatMinutes(data.week.booked_minutes)} / ${formatMinutes(data.week.available_minutes)}`],
                  ['Лист ожидания', `${data.week.waitlist_active} заявок · максимум ${data.week.max_wait_days} дн.`],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex items-baseline justify-between gap-2 border-b border-line-soft pb-1 last:border-0">
                    <dt className="text-ink-muted">{label}</dt>
                    <dd className="font-medium tabular text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
            </SectionCard>

            <SectionCard title="Прогноз спроса" subtitle={`Горизонт ${data.forecast.horizon_days} дней`}>
              <dl className="space-y-1.5 text-[11.5px]">
                {[
                  ['Метод', data.forecast.method],
                  ['Ожидаемо визитов', data.forecast.total_visits],
                  ['Baseline (скользящее среднее)', data.forecast.baseline_total],
                  [
                    'WAPE модели / baseline',
                    `${data.forecast.wape_selected === null ? '—' : `${(data.forecast.wape_selected * 100).toFixed(1)} %`} / ${
                      data.forecast.wape_baseline === null ? '—' : `${(data.forecast.wape_baseline * 100).toFixed(1)} %`
                    }`,
                  ],
                  [
                    'Пиковый день',
                    data.forecast.day_peak
                      ? `${dayMonthWeekdayRu(data.forecast.day_peak.date)} · ${data.forecast.day_peak.value}`
                      : '—',
                  ],
                  [
                    'Минимальный день',
                    data.forecast.day_low
                      ? `${dayMonthWeekdayRu(data.forecast.day_low.date)} · ${data.forecast.day_low.value}`
                      : '—',
                  ],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex items-baseline justify-between gap-2 border-b border-line-soft pb-1 last:border-0">
                    <dt className="text-ink-muted">{label}</dt>
                    <dd className="text-right font-medium text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-[10px] leading-relaxed text-ink-faint">
                Прогноз — вход для решения, а не приказ: смены и слоты подтверждает человек.
              </p>
            </SectionCard>
          </div>

          <SectionCard
            title="Записи с наибольшим риском неявки"
            subtitle={
              data.risk.model_available
                ? `Оценено ${data.risk.scanned} будущих записей · высокий риск ${data.risk.high} · под угрозой ${data.risk.high_risk_minutes} мин`
                : 'ML отключена: риск не рассчитывался'
            }
            contentClassName="overflow-x-auto p-0"
          >
            {data.risk.top.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-ink-muted">
                Нет записей с высоким риском в выбранном срезе.
              </p>
            ) : (
              <table className="w-full min-w-[620px] text-left text-[11.5px]">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-ink-faint">
                  <tr>
                    <th className="px-4 py-2 font-semibold">Запись</th>
                    <th className="px-3 py-2 font-semibold">Пациент</th>
                    <th className="px-3 py-2 font-semibold">Когда</th>
                    <th className="px-3 py-2 font-semibold">Врач / филиал</th>
                    <th className="px-3 py-2 text-right font-semibold">Риск</th>
                    <th className="px-3 py-2 text-right font-semibold">Мин</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {data.risk.top.map((item) => (
                    <tr key={item.appointment_id}>
                      <td className="px-4 py-1.5 font-mono text-[10.5px] text-ink">{item.appointment_id}</td>
                      <td className="px-3 py-1.5 text-ink-muted">{item.patient_ref}</td>
                      <td className="px-3 py-1.5 text-ink-muted">{dayMonthWeekdayRu(item.day)}</td>
                      <td className="px-3 py-1.5 text-ink-muted">
                        {item.doctor} · {item.branch}
                      </td>
                      <td className="px-3 py-1.5 text-right font-semibold text-rose-700">
                        {Math.round(item.probability * 100)} %
                      </td>
                      <td className="px-3 py-1.5 text-right text-ink-muted">{item.duration_minutes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </SectionCard>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 print:grid-cols-3">
            <SectionCard title="Решения по рекомендациям">
              <dl className="space-y-1.5 text-[11.5px]">
                {[
                  ['Ожидают решения', data.decisions.pending],
                  ['Подтверждено', data.decisions.accepted],
                  ['Отклонено', data.decisions.rejected],
                  ['Конверсия', data.decisions.conversion === null ? '—' : `${Math.round(data.decisions.conversion * 100)} %`],
                  ['Добавлено минут', data.decisions.added_minutes],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex items-baseline justify-between gap-2">
                    <dt className="text-ink-muted">{label}</dt>
                    <dd className="font-medium tabular text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
            </SectionCard>

            <SectionCard title="Качество данных">
              <p className="text-2xl font-semibold tabular text-emerald-700">
                {data.quality.passed}/{data.quality.total}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-muted">проверок целостности пройдено</p>
              <p className="mt-2 text-[11px] text-ink-muted">
                Провалено: {data.quality.failed} · предупреждений: {data.quality.warnings}
              </p>
              <Badge tone={data.quality.status === 'healthy' ? 'success' : 'warning'} className="mt-2">
                {data.quality.status === 'healthy' ? 'Данные консистентны' : 'Есть замечания'}
              </Badge>
            </SectionCard>

            <SectionCard title="Паспорт модели">
              <dl className="space-y-1.5 text-[11.5px]">
                {[
                  ['Версия', data.model.version ?? 'н/д'],
                  ['PR-AUC (test)', data.model.pr_auc === null ? 'н/д' : data.model.pr_auc.toFixed(3)],
                  ['ROC-AUC (test)', data.model.roc_auc === null ? 'н/д' : data.model.roc_auc.toFixed(3)],
                  ['ECE калибровки', data.model.ece === null ? 'н/д' : data.model.ece.toFixed(3)],
                  ['Порог', data.model.threshold === null ? 'н/д' : data.model.threshold.toFixed(2)],
                  [
                    'Паритет Python↔TS',
                    data.model.parity_max_abs_diff === null ? 'н/д' : data.model.parity_max_abs_diff.toExponential(1),
                  ],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex items-baseline justify-between gap-2">
                    <dt className="text-ink-muted">{label}</dt>
                    <dd className="font-medium tabular text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
            </SectionCard>
          </div>

          <SectionCard title="Что сделать на следующей неделе" subtitle="Действия сформулированы по данным, а не по шаблону">
            <ul className="space-y-1.5">
              {data.actions.map((action) => (
                <li key={action.title} className="flex items-start gap-2 rounded-lg border border-line-soft px-2.5 py-1.5">
                  <Badge tone={PRIORITY_TONE[action.priority]}>
                    {action.priority === 'high' ? 'Срочно' : action.priority === 'medium' ? 'Важно' : 'Наблюдение'}
                  </Badge>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-medium text-ink">{action.title}</p>
                    <p className="text-[10.5px] leading-relaxed text-ink-muted">{action.detail}</p>
                  </div>
                  <Link
                    href={action.href}
                    className={cn(
                      'no-print shrink-0 rounded-md border border-line px-1.5 py-0.5 text-[10px] text-ink-muted hover:bg-slate-50',
                    )}
                  >
                    Открыть
                  </Link>
                </li>
              ))}
            </ul>
          </SectionCard>

          <footer className="rounded-lg border border-line-soft bg-slate-50/60 px-4 py-3 text-[10px] leading-relaxed text-ink-muted">
            <p className="flex items-center gap-1 font-semibold text-ink-soft">
              Источники данных
              <InfoHint text="Все показатели отчёта получены из этих источников; выдуманных чисел нет." />
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {data.sources.map((source) => (
                <li key={source}>{source}</li>
              ))}
            </ul>
            <p className="mt-1.5 italic">{data.disclaimer}</p>
          </footer>
        </article>
      ) : null}
    </div>
  );
}
