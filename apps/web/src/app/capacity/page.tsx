'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useApi } from '@/lib/useApi';
import { useApp } from '@/components/providers';
import { FiltersBar } from '@/components/filters-bar';
import { PageHeader } from '@/components/page-header';
import { Badge, BarList, Button, Card, EmptyState, ErrorState, MetricCard, SectionCard, Segmented, Skeleton, cn } from '@/components/ui';
import type { CapacityResponse } from '@/core/capacity';
import { formatDateRu, formatMinutes, formatTime } from '@/lib/time';
import { downloadCsv } from '@/lib/csv';

const WEEKDAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

function weekdayOf(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

/** Colour is always paired with the numeric value — never colour-only encoding. */
function barTone(value: number | null): string {
  if (value === null) return 'bg-slate-200';
  if (value >= 0.9) return 'bg-rose-400';
  if (value >= 0.75) return 'bg-amber-400';
  if (value >= 0.5) return 'bg-emerald-400';
  return 'bg-sky-400';
}

function utilizationTone(value: number | null): { bg: string; text: string; label: string } {
  if (value === null) return { bg: 'bg-slate-50', text: 'text-ink-faint', label: 'нет смены' };
  if (value >= 0.9) return { bg: 'bg-rose-100', text: 'text-rose-900', label: 'перегрузка' };
  if (value >= 0.75) return { bg: 'bg-amber-100', text: 'text-amber-900', label: 'высокая' };
  if (value >= 0.5) return { bg: 'bg-emerald-50', text: 'text-emerald-900', label: 'норма' };
  return { bg: 'bg-sky-50', text: 'text-sky-900', label: 'есть запас' };
}

export default function CapacityPage() {
  const { filters, pushToast } = useApp();
  const [view, setView] = useState<'doctors' | 'rooms' | 'specialties'>('doctors');

  const { data, error, loading, refreshing, refresh } = useApi<CapacityResponse>(
    '/capacity',
    { branch: filters.branch || undefined, specialty: filters.specialty || undefined },
    [filters.branch, filters.specialty],
  );

  const dayTotals = useMemo(() => {
    if (!data) return [];
    return data.days.map((day) => {
      const cells = data.heatmap.filter((cell) => cell.day === day);
      const available = cells.reduce((sum, cell) => sum + cell.available_minutes, 0);
      const booked = cells.reduce((sum, cell) => sum + cell.booked_minutes, 0);
      const freeSlots = data.free_windows.filter((window) => window.date === day).length;
      const doctorsOn = new Set(cells.filter((cell) => cell.is_working).map((cell) => cell.doctor_id)).size;
      return {
        day,
        available,
        booked,
        utilization: available > 0 ? booked / available : null,
        doctorsOn,
        freeSlotsSample: freeSlots,
      };
    });
  }, [data]);

  const doctorRows = useMemo(() => {
    if (!data) return [];
    const map = new Map<
      string,
      { doctor_id: string; doctor_name: string; specialty_name: string; branch_id: string; cells: Map<string, typeof data.heatmap[number]> }
    >();
    for (const cell of data.heatmap) {
      const row = map.get(cell.doctor_id) ?? {
        doctor_id: cell.doctor_id,
        doctor_name: cell.doctor_name,
        specialty_name: cell.specialty_name,
        branch_id: cell.branch_id,
        cells: new Map(),
      };
      row.cells.set(cell.day, cell);
      map.set(cell.doctor_id, row);
    }
    return [...map.values()].sort((a, b) => a.doctor_name.localeCompare(b.doctor_name, 'ru'));
  }, [data]);

  const exportCsv = () => {
    if (!data) return;
    downloadCsv(
      'medflow-capacity.csv',
      data.heatmap.map((cell) => ({
        day: cell.day,
        doctor_id: cell.doctor_id,
        doctor: cell.doctor_name,
        specialty: cell.specialty_name,
        branch: cell.branch_id,
        available_minutes: cell.available_minutes,
        booked_minutes: cell.booked_minutes,
        utilization: cell.utilization === null ? '' : cell.utilization.toFixed(4),
      })),
    );
    pushToast({ tone: 'success', title: 'CSV выгружен', description: 'Матрица загрузки врачей сохранена.' });
  };

  const freeWindows = data?.free_windows.slice(0, 24) ?? [];

  return (
    <div>
      <PageHeader
        title="Мощности и свободные слоты"
        description="Кто и когда свободен: загрузка врачей, кабинетов и специальностей на сегодня и 7 дней вперёд — с точной формулой «занято / доступно»."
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
          <div className="mb-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label="Загрузка сети"
              value={data.summary.utilization === null ? '—' : `${(data.summary.utilization * 100).toFixed(1)}%`}
              unit={`${formatMinutes(data.summary.booked_minutes)} занято из ${formatMinutes(data.summary.available_minutes)}`}
              hint="Отношение занятых минут к доступным минутам смен за окно «сегодня + 7 дней»."
              tone={
                data.summary.utilization === null
                  ? 'neutral'
                  : data.summary.utilization > 0.85
                    ? 'bad'
                    : data.summary.utilization > 0.7
                      ? 'warn'
                      : 'good'
              }
              bar={data.summary.utilization === null ? null : { value: data.summary.utilization }}
              icon="📊"
            />
            <MetricCard
              label="Свободные слоты"
              value={data.summary.free_slots.toLocaleString('ru-RU')}
              unit={`≈ ${formatMinutes(data.summary.free_minutes)} доступного времени`}
              hint="Слоты со статусом free в окне планирования. Сюда могут быть поставлены пациенты из листа ожидания."
              tone="good"
              icon="🗓"
            />
            <MetricCard
              label="Заблокированные слоты"
              value={String(data.summary.blocked_slots)}
              unit="административная блокировка"
              hint="Слоты, закрытые вручную (учёба, отпуск, техработы). Рекомендации их не используют."
              tone={data.summary.blocked_slots > 100 ? 'warn' : 'neutral'}
              icon="🔒"
            />
            <MetricCard
              label="Дни с проблемами"
              value={`${data.summary.overbooked_days} / ${data.summary.underbooked_days}`}
              unit="перегружено / недогружено"
              hint="Перегрузка — загрузка выше 90%, недогрузка — ниже 50%. Такие дни — кандидаты на перебалансировку."
              tone={data.summary.overbooked_days > 0 ? 'bad' : data.summary.underbooked_days > 0 ? 'warn' : 'good'}
              icon="⚖️"
            />
          </div>

          <SectionCard
            title="Загрузка по дням"
            subtitle="Сколько минут доступно, сколько уже занято и сколько свободных слотов осталось."
            action={<Badge tone="neutral">окно {formatDateRu(data.meta.from)} — {formatDateRu(data.meta.to)}</Badge>}
            contentClassName="px-0"
          >
            <div className="overflow-x-auto thin-scroll">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-ink-faint">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">День</th>
                    <th className="px-3 py-1.5 text-right font-medium">Врачей</th>
                    <th className="px-3 py-1.5 text-right font-medium">Доступно</th>
                    <th className="px-3 py-1.5 text-right font-medium">Занято</th>
                    <th className="px-3 py-1.5 font-medium">Загрузка</th>
                    <th className="px-3 py-1.5 font-medium">Статус</th>
                  </tr>
                </thead>
                <tbody>
                  {dayTotals.map((row) => {
                    const tone = utilizationTone(row.utilization);
                    return (
                      <tr key={row.day} className="border-t border-line-soft">
                        <td className="px-3 py-1.5">
                          <span className="text-ink">{formatDateRu(row.day)}</span>
                          <span className="ml-1 text-[10px] text-ink-faint">{weekdayOf(row.day)}</span>
                        </td>
                        <td className="px-3 py-1.5 text-right tabular text-ink-muted">
                          {row.doctorsOn === 0 ? '—' : row.doctorsOn}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular text-ink-muted">
                          {row.available === 0 ? '—' : formatMinutes(row.available)}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular text-ink-muted">
                          {row.available === 0 ? '—' : formatMinutes(row.booked)}
                        </td>
                        <td className="px-3 py-1.5">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-line-soft">
                              <div
                                className={cn('h-full', barTone(row.utilization))}
                                style={{ width: `${Math.round((row.utilization ?? 0) * 100)}%` }}
                              />
                            </div>
                            <span className="tabular text-ink-soft">
                              {row.utilization === null ? '—' : `${(row.utilization * 100).toFixed(0)}%`}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-1.5">
                          {row.available === 0 ? (
                            <Badge tone="neutral">выходной</Badge>
                          ) : (
                            <span className={cn('text-[10px] font-medium', tone.text)}>{tone.label}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <SectionCard
            className="mt-3"
            title="Матрица загрузки"
            subtitle="Строка — ресурс, столбец — день. В каждой клетке — процент и минуты, цвет только помогает глазу."
            action={
              <Segmented
                ariaLabel="Разрез матрицы"
                value={view}
                onChange={(value) => setView(value as typeof view)}
                options={[
                  { value: 'doctors', label: 'Врачи' },
                  { value: 'rooms', label: 'Кабинеты' },
                  { value: 'specialties', label: 'Специальности' },
                ]}
              />
            }
            contentClassName="px-0"
          >
            {data.heatmap.length === 0 ? (
              <EmptyState
                icon="🩺"
                title="Нет смен в выбранном срезе"
                description="Для выбранного филиала и специальности на ближайшие дни смены не запланированы."
              />
            ) : view === 'doctors' ? (
              <div className="overflow-x-auto thin-scroll">
                <table className="w-full min-w-[720px] border-separate border-spacing-0 text-[10px]">
                  <thead>
                    <tr>
                      <th className="sticky left-0 z-10 bg-surface px-3 py-1.5 text-left text-[10px] font-medium uppercase tracking-wide text-ink-faint">
                        Врач
                      </th>
                      {data.days.map((day) => (
                        <th key={day} className="px-1 py-1.5 text-center font-medium text-ink-faint">
                          <span className="block">{formatDateRu(day).slice(0, 5)}</span>
                          <span className="block text-[9px] font-normal">{weekdayOf(day)}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {doctorRows.map((row) => (
                      <tr key={row.doctor_id}>
                        <td className="sticky left-0 z-10 max-w-[190px] truncate bg-surface px-3 py-1 text-ink-soft">
                          <span className="block truncate">{row.doctor_name}</span>
                          <span className="block text-[9px] text-ink-faint">{row.specialty_name}</span>
                        </td>
                        {data.days.map((day) => {
                          const cell = row.cells.get(day);
                          const tone = utilizationTone(cell?.utilization ?? null);
                          return (
                            <td key={day} className="p-0.5">
                              <div
                                className={cn('rounded px-1 py-1 text-center', tone.bg)}
                                title={
                                  cell
                                    ? `${row.doctor_name} · ${formatDateRu(day)}: занято ${cell.booked_minutes} из ${cell.available_minutes} мин`
                                    : `${row.doctor_name} · ${formatDateRu(day)}: нет смены`
                                }
                              >
                                <span className={cn('block tabular font-medium', tone.text)}>
                                  {cell?.utilization === null || !cell ? '—' : `${Math.round(cell.utilization * 100)}%`}
                                </span>
                                <span className={cn('block text-[8px] opacity-80', tone.text)}>
                                  {cell ? `${cell.booked_minutes}/${cell.available_minutes}` : 'вых.'}
                                </span>
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="grid gap-4 px-3 md:grid-cols-2">
                {view === 'rooms' ? (
                  <BarList
                    items={[...data.rooms]
                      .sort((a, b) => (b.utilization ?? 0) - (a.utilization ?? 0))
                      .map((room) => ({
                        label: `${room.room_id} · ${room.branch_id.replace('BR-', '')}`,
                        value: Math.round((room.utilization ?? 0) * 100),
                        detail: `${formatMinutes(room.booked_minutes)} из ${formatMinutes(room.available_minutes)} · тип ${room.room_type}`,
                      }))}
                    unit="%"
                    tone="brand"
                  />
                ) : (
                  <BarList
                    items={data.by_specialty.map((item) => ({
                      label: item.specialty_name,
                      value: Math.round((item.utilization ?? 0) * 100),
                      detail: `свободно ${item.free_slots} слотов · ${formatMinutes(item.free_minutes)}`,
                    }))}
                    unit="%"
                    tone="brand"
                  />
                )}
              </div>
            )}
          </SectionCard>

          <div className="mt-3 grid gap-3 xl:grid-cols-[1.3fr_1fr]">
            <SectionCard
              title="Свободные слоты на ближайшие часы"
              subtitle="Готовые окна, куда можно поставить пациента из листа ожидания без нарушения смены врача."
              action={
                <Link href="/recommendations" className="text-[11px] font-medium text-brand-700 hover:underline">
                  К рекомендациям →
                </Link>
              }
              contentClassName="px-0"
            >
              {freeWindows.length === 0 ? (
                <EmptyState
                  icon="⏳"
                  title="Свободных слотов нет"
                  description="Все слоты в окне заняты или заблокированы. Это сигнал открыть дополнительную смену."
                />
              ) : (
                <div className="max-h-[420px] overflow-auto thin-scroll">
                  <table className="w-full text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wide text-ink-faint">
                      <tr>
                        <th className="px-3 py-1.5 font-medium">Когда</th>
                        <th className="px-3 py-1.5 font-medium">Врач / специальность</th>
                        <th className="px-3 py-1.5 font-medium">Кабинет</th>
                        <th className="px-3 py-1.5 text-right font-medium">Длительность</th>
                      </tr>
                    </thead>
                    <tbody>
                      {freeWindows.map((window) => (
                        <tr key={window.slot_id} className="border-t border-line-soft">
                          <td className="px-3 py-1.5">
                            <span className="text-ink">{formatDateRu(window.date)}</span>
                            <span className="ml-1 tabular text-[10px] text-ink-muted">
                              {formatTime(window.start_at)}–{formatTime(window.end_at)}
                            </span>
                          </td>
                          <td className="px-3 py-1.5">
                            <span className="block text-ink-soft">{window.doctor_name}</span>
                            <span className="block text-[10px] text-ink-faint">
                              {window.specialty_name} · {window.branch_name.replace('MedLine ', '')}
                            </span>
                          </td>
                          <td className="px-3 py-1.5 text-[10px] text-ink-muted">{window.room_id}</td>
                          <td className="px-3 py-1.5 text-right tabular text-ink-muted">
                            {formatMinutes(window.duration_minutes)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>

            <SectionCard title="Загрузка по специальностям" subtitle="Где есть свободные мощности, а где уже тесно.">
              <BarList
                items={data.by_specialty.map((item) => ({
                  label: item.specialty_name,
                  value: Math.round((item.utilization ?? 0) * 100),
                  detail: `${formatMinutes(item.booked_minutes)} / ${formatMinutes(item.available_minutes)} · свободно ${item.free_slots}`,
                }))}
                unit="%"
                tone="brand"
              />
              <p className="mt-2 rounded-md bg-slate-50 p-2 text-[10px] leading-relaxed text-ink-muted">
                Загрузка &gt; 90% — риск переработки и очередей; &lt; 50% — недозагрузка смены. Оба случая попадают в
                рекомендации как кандидаты на перебалансировку (только с подтверждением человека).
              </p>
            </SectionCard>
          </div>
        </>
      ) : null}
    </div>
  );
}
