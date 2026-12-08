'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import { ScenarioChart } from '@/components/charts';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  InfoHint,
  MetricCard,
  SectionCard,
  Segmented,
  Skeleton,
  cn,
} from '@/components/ui';
import { apiPost, buildQuery } from '@/lib/client';
import type { SimulationInput, SimulationResult, SimulationTarget } from '@/core/simulate';
import { dayMonthWeekdayRu, formatMinutes } from '@/lib/time';
import { downloadCsv } from '@/lib/csv';
import { WhatIfPanel } from '@/components/whatif-panel';

/**
 * Симулятор недели: «что будет, если охватить напоминанием N % рискованных записей
 * и добавить M смен». Ничего не меняет в базе — это песочница решений с прозрачной математикой.
 */

const PRESETS: Array<{ id: string; label: string; hint: string; values: Pick<SimulationInput, 'reminders_pct' | 'overbooking_pct' | 'extra_shifts'> }> = [
  {
    id: 'careful',
    label: 'Осторожный',
    hint: 'Только обзвон, без изменения расписания',
    values: { reminders_pct: 40, overbooking_pct: 0, extra_shifts: 0 },
  },
  {
    id: 'balanced',
    label: 'Сбалансированный',
    hint: 'Обзвон + переиспользование освободившихся окон',
    values: { reminders_pct: 70, overbooking_pct: 0, extra_shifts: 1 },
  },
  {
    id: 'bold',
    label: 'Смелый',
    hint: 'Максимальный обзвон и две дополнительные смены',
    values: { reminders_pct: 100, overbooking_pct: 5, extra_shifts: 2 },
  },
];

function Slider({
  id,
  label,
  hint,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-ink">
          {label}
        </label>
        <output htmlFor={id} className="rounded-md bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-800">
          {value}
          {suffix}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-200 accent-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-[10.5px] leading-relaxed text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export default function SimulatorPage() {
  const { filters, meta, pushToast, mlEnabled } = useApp();
  const [preset, setPreset] = useState<string>('balanced');
  const [reminders, setReminders] = useState(70);
  const [overbooking, setOverbooking] = useState(0);
  const [shifts, setShifts] = useState(1);
  const [target, setTarget] = useState<SimulationTarget>('high_risk');
  const [data, setData] = useState<SimulationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const query = useMemo(
    () =>
      buildQuery({
        branch: filters.branch || undefined,
        specialty: filters.specialty || undefined,
      }),
    [filters.branch, filters.specialty],
  );

  const run = useCallback(
    async (signal: { cancelled: boolean }) => {
      setLoading(true);
      try {
        const result = await apiPost<SimulationResult>(`/simulate${query}`, {
          reminders_pct: reminders,
          overbooking_pct: overbooking,
          extra_shifts: shifts,
          target,
        });
        if (signal.cancelled) return;
        setData(result);
        setError(null);
      } catch (caught) {
        if (signal.cancelled) return;
        setError(caught instanceof Error ? caught.message : 'Не удалось рассчитать сценарий');
      } finally {
        if (!signal.cancelled) setLoading(false);
      }
    },
    [overbooking, query, reminders, shifts, target],
  );

  // Дебаунс: ползунки не должны стрелять запросами на каждый пиксель.
  useEffect(() => {
    const signal = { cancelled: false };
    const timer = setTimeout(() => void run(signal), 220);
    return () => {
      signal.cancelled = true;
      clearTimeout(timer);
    };
  }, [run]);

  const applyPreset = (id: string) => {
    const next = PRESETS.find((item) => item.id === id);
    if (!next) return;
    setPreset(id);
    setReminders(next.values.reminders_pct);
    setOverbooking(next.values.overbooking_pct);
    setShifts(next.values.extra_shifts);
  };

  const chartData = (data?.days ?? []).map((day) => ({
    date: day.date,
    baseline: Math.round(day.expected_attended_baseline),
    scenario: Math.round(day.expected_attended_scenario),
    freeMinutes: Math.round(day.free_minutes_scenario),
  }));

  const exportScenario = () => {
    if (!data) return;
    downloadCsv(
      `medflow-scenario-rem${data.inputs.reminders_pct}-ovb${data.inputs.overbooking_pct}-shift${data.inputs.extra_shifts}.csv`,
      data.days.map((day) => ({
        date: day.date,
        appointments: day.appointments,
        attended_baseline: day.expected_attended_baseline,
        attended_scenario: day.expected_attended_scenario,
        no_show_baseline: day.expected_no_show_baseline,
        no_show_scenario: day.expected_no_show_scenario,
        utilization_baseline: day.utilization_baseline === null ? '' : Math.round(day.utilization_baseline * 100),
        utilization_scenario: day.utilization_scenario === null ? '' : Math.round(day.utilization_scenario * 100),
        free_minutes_baseline: day.free_minutes_baseline,
        free_minutes_scenario: day.free_minutes_scenario,
      })),
    );
    pushToast({ tone: 'success', title: 'Сценарий выгружен', description: 'CSV по дням сохранён на устройство.' });
  };

  const delta = data?.delta;
  const positive = (delta?.attended_visits ?? 0) > 0;

  return (
    <div>
      <PageHeader
        title="Сценарии недели"
        description="Песочница решений: оцените эффект обзвона, перебронирования и дополнительных смен до того, как менять расписание. Расчёт использует те же коэффициенты модели, что и прогноз неявки; данные не изменяются."
        badge={<Badge tone="info">Что если</Badge>}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={exportScenario} disabled={!data}>
              CSV сценария
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void run({ cancelled: false })} loading={loading}>
              Пересчитать
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        {/* ------------------------------------------------------------- controls */}
        <div className="space-y-3">
          <SectionCard
            title="Параметры сценария"
            subtitle="Меняются только условия — данные клиники не затрагиваются"
          >
            <div className="space-y-4">
              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">Пресет</p>
                <Segmented
                  ariaLabel="Пресеты сценария"
                  size="sm"
                  value={preset}
                  onChange={applyPreset}
                  options={PRESETS.map((item) => ({ value: item.id, label: item.label }))}
                />
                <p className="mt-1 text-[10.5px] text-ink-muted">
                  {PRESETS.find((item) => item.id === preset)?.hint ?? 'Свой набор параметров'}
                </p>
              </div>

              <Slider
                id="reminders"
                label="Охват напоминанием"
                suffix=" %"
                min={0}
                max={100}
                step={5}
                value={reminders}
                onChange={(value) => {
                  setPreset('custom');
                  setReminders(value);
                }}
                hint={
                  data
                    ? `Напоминание получат ${data.population.covered} из ${data.population.target_size} записей целевой группы`
                    : 'Записи сортируются по вероятности неявки — сначала самые рискованные'
                }
              />
              <Slider
                id="overbooking"
                label="Перебронирование"
                suffix=" %"
                min={0}
                max={20}
                step={1}
                value={overbooking}
                onChange={(value) => {
                  setPreset('custom');
                  setOverbooking(value);
                }}
                hint={
                  data
                    ? `Добавит примерно ${data.scenario.extra_slots} слотов сверх ${data.baseline.free_slots} свободных`
                    : 'Дополнительные слоты сверх опубликованных'
                }
              />
              <Slider
                id="shifts"
                label="Дополнительные смены"
                suffix=""
                min={0}
                max={10}
                step={1}
                value={shifts}
                onChange={(value) => {
                  setPreset('custom');
                  setShifts(value);
                }}
                hint="Одна смена = 8 часов одного врача (без учёта кабинета)"
              />

              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                  Кого охватываем
                </p>
                <Segmented
                  ariaLabel="Целевая группа обзвона"
                  size="sm"
                  value={target}
                  onChange={(value) => setTarget(value as SimulationTarget)}
                  options={[
                    { value: 'high_risk', label: 'Высокий риск' },
                    { value: 'unconfirmed', label: 'Неподтверждённые' },
                  ]}
                />
              </div>

              <div className="rounded-lg bg-slate-50 px-2.5 py-2 text-[10.5px] leading-relaxed text-ink-muted">
                Срез: {filters.branch ? meta?.branches.find((b) => b.branch_id === filters.branch)?.name ?? filters.branch : 'вся сеть'}
                {filters.specialty
                  ? ` · ${meta?.specialties.find((s) => s.code === filters.specialty)?.name ?? filters.specialty}`
                  : ''}
                . Горизонт: 7 дней.
              </div>
            </div>
          </SectionCard>

          <SectionCard title="Почему расчёт честный" subtitle="Допущения перечислены явно">
            <ol className="space-y-1.5 text-[11px] leading-relaxed text-ink-muted">
              {(data?.assumptions ?? []).map((item, index) => (
                <li key={index} className="flex gap-1.5">
                  <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-brand-500" aria-hidden />
                  {item}
                </li>
              ))}
            </ol>
            <p className="mt-2 border-t border-line-soft pt-2 text-[10.5px] italic text-ink-faint">
              {data?.disclaimer ?? 'Оценка по модели, не гарантия результата.'}
            </p>
          </SectionCard>
        </div>

        {/* -------------------------------------------------------------- results */}
        <div className="space-y-3">
          {error ? <ErrorState message={error} onRetry={() => void run({ cancelled: false })} /> : null}

          {!mlEnabled ? (
            <Card className="border-amber-200 bg-amber-50 px-3 py-2.5 text-[11.5px] text-amber-900">
              ML-модуль отключён: эффект напоминаний не рассчитывается. Симулятор покажет только изменения
              мощности и листа ожидания — без выдуманных вероятностей.
            </Card>
          ) : null}

          {loading && !data ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((key) => (
                <Skeleton key={key} className="h-24" />
              ))}
            </div>
          ) : null}

          {data ? (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <MetricCard
                  label="Дополнительные визиты"
                  value={`${delta!.attended_visits > 0 ? '+' : ''}${delta!.attended_visits}`}
                  hint={
                    delta!.interval
                      ? `${delta!.attended_pct} % к базовому потоку · 80 % интервал: ${delta!.interval.p10 > 0 ? '+' : ''}${
                          delta!.interval.p10
                        }…+${delta!.interval.p90} визитов`
                      : `${delta!.attended_pct} % к базовому потоку · ожидаемо ${data.scenario.expected_attended} из ${data.population.future_appointments}`
                  }
                  tone={positive ? 'good' : 'neutral'}
                />
                <MetricCard
                  label="Сохранённые минуты"
                  value={`${delta!.saved_minutes > 0 ? '+' : ''}${delta!.saved_minutes}`}
                  hint={`${formatMinutes(Math.max(0, delta!.saved_minutes))} врачебного времени без новых смен`}
                  tone={delta!.saved_minutes > 0 ? 'good' : 'neutral'}
                />
                <MetricCard
                  label="Лист ожидания"
                  value={String(delta!.waitlist_served)}
                  hint={`из ${data.population.waitlist_active} заявок · средняя ${data.population.avg_waitlist_minutes} мин`}
                  tone={delta!.waitlist_served > 0 ? 'brand' : 'neutral'}
                />
                <MetricCard
                  label="Утилизация"
                  value={
                    data.scenario.utilization === null
                      ? '—'
                      : `${Math.round(data.scenario.utilization * 100)} %`
                  }
                  hint={
                    delta!.utilization_pp === null
                      ? 'нет данных о мощности'
                      : `${delta!.utilization_pp > 0 ? '+' : ''}${delta!.utilization_pp} п.п. · перегрузка: ${data.scenario.overload_days} дн.`
                  }
                  tone={delta!.utilization_pp !== null && delta!.utilization_pp > 15 ? 'warn' : 'neutral'}
                />
              </div>

              {data.warnings.length > 0 ? (
                <Card className="border-amber-200 bg-amber-50/70 px-3 py-2.5">
                  <p className="text-[11px] font-semibold text-amber-900">Обратите внимание</p>
                  <ul className="mt-1 space-y-1 text-[11px] leading-relaxed text-amber-900">
                    {data.warnings.map((warning) => (
                      <li key={warning}>— {warning}</li>
                    ))}
                  </ul>
                </Card>
              ) : null}

              <SectionCard
                title="Ожидаемые визиты по дням"
                subtitle="Столбцы — базовый и планируемый поток; линия — свободные минуты в сценарии"
                action={
                  <span className="text-[10px] text-ink-faint">
                    {data.meta.from} … {data.meta.to}
                  </span>
                }
              >
                <ScenarioChart data={chartData} />
                <div className="mt-2 grid grid-cols-2 gap-2 text-[10.5px] text-ink-muted sm:grid-cols-4">
                  <p>
                    Базовый поток: <span className="font-semibold text-ink">{data.baseline.expected_attended}</span> визитов
                  </p>
                  <p>
                    Сценарий: <span className="font-semibold text-ink">{data.scenario.expected_attended}</span> визитов
                  </p>
                  <p>
                    Неявки: <span className="font-semibold text-ink">{data.baseline.expected_no_show}</span> →{' '}
                    <span className="font-semibold text-ink">{data.scenario.expected_no_show}</span>
                  </p>
                  <p>
                    Свободно: <span className="font-semibold text-ink">{formatMinutes(data.scenario.free_minutes)}</span>
                  </p>
                </div>
              </SectionCard>

              <SectionCard
                title="Детализация по дням"
                subtitle="Все значения — ожидаемые (сумма вероятностей), а не факт"
                contentClassName="overflow-x-auto p-0"
              >
                <table className="w-full min-w-[560px] text-left text-[11.5px]">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-ink-faint">
                    <tr>
                      <th className="px-3 py-2 font-semibold">День</th>
                      <th className="px-3 py-2 text-right font-semibold">Записей</th>
                      <th className="px-3 py-2 text-right font-semibold">Дойдут (база)</th>
                      <th className="px-3 py-2 text-right font-semibold">Дойдут (сценарий)</th>
                      <th className="px-3 py-2 text-right font-semibold">Неявки</th>
                      <th className="px-3 py-2 text-right font-semibold">Свободно, мин</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft">
                    {data.days.map((day) => {
                      const gained = day.expected_attended_scenario - day.expected_attended_baseline;
                      return (
                        <tr key={day.date} className="hover:bg-slate-50/70">
                          <td className="px-3 py-1.5 font-medium text-ink">{dayMonthWeekdayRu(day.date)}</td>
                          <td className="px-3 py-1.5 text-right text-ink-muted">{day.appointments}</td>
                          <td className="px-3 py-1.5 text-right text-ink-muted">{day.expected_attended_baseline}</td>
                          <td className="px-3 py-1.5 text-right font-medium text-ink">
                            {day.expected_attended_scenario}
                            {gained > 0.05 ? (
                              <span className="ml-1 text-[10px] font-semibold text-emerald-700">+{gained.toFixed(1)}</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-1.5 text-right text-ink-muted">
                            {day.expected_no_show_baseline} → {day.expected_no_show_scenario}
                          </td>
                          <td className="px-3 py-1.5 text-right text-ink-muted">{day.free_minutes_scenario}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </SectionCard>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  disabled
                  title="Сценарий не применяется автоматически: изменения расписания подтверждает человек"
                >
                  Применить (после пилота)
                </Button>
                <Link
                  href="/outreach"
                  className={cn(
                    'inline-flex items-center rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-soft hover:bg-slate-50',
                  )}
                >
                  Перейти к обзвону
                </Link>
                <Link
                  href="/recommendations"
                  className="inline-flex items-center rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-soft hover:bg-slate-50"
                >
                  Подобрать слоты листу ожидания
                </Link>
                <span className="ml-auto flex items-center gap-1 text-[10.5px] text-ink-faint">
                  <InfoHint text="Симулятор не меняет расписание: эффект проверяется в пилоте — рандомизированная группа обзвона против контрольной." />
                  Сценарий не применяется автоматически
                </span>
              </div>
            </>
          ) : null}
        </div>
      </div>
      <div className="mt-4">
        <WhatIfPanel />
      </div>
    </div>
  );
}
