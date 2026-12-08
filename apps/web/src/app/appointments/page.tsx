'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useApi } from '@/lib/useApi';
import { apiPost } from '@/lib/client';
import { useApp } from '@/components/providers';
import { FiltersBar } from '@/components/filters-bar';
import { PageHeader } from '@/components/page-header';
import { RiskBadge, RiskPanel } from '@/components/risk';
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  ErrorState,
  KeyValue,
  SectionCard,
  Segmented,
  Skeleton,
  SkeletonCard,
  cn,
} from '@/components/ui';
import type { AppointmentsResponse, AppointmentItem } from '@/core/appointments';
import { CHANNEL_LABELS, STATUS_LABELS } from '@/core/config';
import { formatDateRu, formatDateTimeRu, formatMinutes, formatTime } from '@/lib/time';
import { downloadCsv } from '@/lib/csv';

type Scope = 'upcoming' | 'history' | 'all';
type RiskFilter = 'all' | 'low' | 'medium' | 'high';
type Sort = 'start_asc' | 'start_desc' | 'risk_desc' | 'risk_asc';

const RISK_OPTIONS: Array<{ value: RiskFilter; label: string }> = [
  { value: 'all', label: 'Все' },
  { value: 'high', label: 'Высокий' },
  { value: 'medium', label: 'Средний' },
  { value: 'low', label: 'Низкий' },
];

export default function AppointmentsPage() {
  const { filters, meta, mlEnabled, pushToast, canDo } = useApp();
  const [scope, setScope] = useState<Scope>('upcoming');
  const [risk, setRisk] = useState<RiskFilter>('all');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState<Sort>('start_asc');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AppointmentItem | null>(null);
  const [creatingTask, setCreatingTask] = useState(false);
  const initialized = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  // Deep links from the dashboard: ?risk=high&scope=upcoming
  useEffect(() => {
    if (initialized.current || typeof window === 'undefined') return;
    initialized.current = true;
    const params = new URLSearchParams(window.location.search);
    const urlRisk = params.get('risk');
    const urlScope = params.get('scope');
    if (urlRisk && ['low', 'medium', 'high', 'all'].includes(urlRisk)) setRisk(urlRisk as RiskFilter);
    if (urlScope && ['upcoming', 'history', 'all'].includes(urlScope)) setScope(urlScope as Scope);
    if (urlRisk === 'high' || urlScope === 'upcoming') setSort('risk_desc');
  }, []);

  useEffect(() => {
    setPage(1);
  }, [scope, risk, status, sort, debouncedSearch, filters.branch, filters.specialty, filters.from, filters.to]);

  const { data, error, loading, refreshing, refresh } = useApi<AppointmentsResponse>(
    '/appointments',
    {
      branch: filters.branch || undefined,
      specialty: filters.specialty || undefined,
      from: filters.from || undefined,
      to: filters.to || undefined,
      scope,
      risk,
      status,
      sort,
      q: debouncedSearch || undefined,
      page,
      pageSize: 25,
    },
    [filters.branch, filters.specialty, filters.from, filters.to, scope, risk, status, sort, debouncedSearch, page],
  );

  const detail = useApi<{
    appointment: AppointmentItem;
    risk: AppointmentItem['risk'];
    patient_history: { attended: number; no_shows: number; cancellations: number; last_visit: string | null };
    day_load: { branch_appointments: number };
  }>(selected ? `/appointments/${selected.appointment_id}` : null, undefined, [selected?.appointment_id]);

  const addToOutreach = async () => {
    if (!selected) return;
    setCreatingTask(true);
    try {
      const result = await apiPost<{ created: number; skipped: number }>('/outreach', {
        appointment_ids: [selected.appointment_id],
      });
      pushToast({
        tone: result.created > 0 ? 'success' : 'info',
        title: result.created > 0 ? 'Задача на обзвон создана' : 'Задача уже существует',
        description:
          result.created > 0
            ? `Запись ${selected.appointment_id} добавлена в список обзвона.`
            : 'Для этой записи уже есть открытая задача.',
      });
    } catch (caught) {
      pushToast({
        tone: 'error',
        title: 'Не удалось создать задачу',
        description: caught instanceof Error ? caught.message : 'Ошибка',
      });
    } finally {
      setCreatingTask(false);
    }
  };

  const exportHref = useMemo(() => {
    const params = new URLSearchParams({ entity: 'appointments', from: filters.from, to: filters.to });
    if (filters.branch) params.set('branch', filters.branch);
    if (filters.specialty) params.set('specialty', filters.specialty);
    return `/api/v1/export?${params.toString()}`;
  }, [filters.branch, filters.specialty, filters.from, filters.to]);

  const exportCsv = () => {
    if (!data) return;
    downloadCsv(
      `medflow-appointments-${filters.from}_${filters.to}.csv`,
      data.items.map((item) => ({
        appointment_id: item.appointment_id,
        patient_ref: item.patient_ref,
        branch: item.branch_name,
        specialty: item.specialty_name,
        doctor: item.doctor_name,
        room: item.room_id,
        starts_at: item.scheduled_start_at,
        duration: item.duration_minutes,
        status: item.status_label,
        channel: item.channel_label,
        lead_time_days: item.lead_time_days,
        risk_probability: item.risk ? item.risk.probability.toFixed(4) : '',
        risk_level: item.risk?.level ?? '',
      })),
    );
    pushToast({ tone: 'success', title: 'CSV выгружен', description: 'Текущая страница реестра сохранена.' });
  };

  const riskCounts = data?.summary;
  const showRisk = mlEnabled;

  return (
    <div>
      <PageHeader
        title="Записи и риски неявки"
        description="Реестр записей с фильтрами, риском неявки и объяснением факторов. Прогноз строится только для будущих записей и никогда не является основанием для отказа в помощи."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={refresh} loading={refreshing}>
              Обновить
            </Button>
            <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!data}>
              CSV страницы
            </Button>
            <a
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:bg-slate-50"
              href={exportHref}
              title="Выгрузить весь срез за период (не только текущую страницу)"
            >
              CSV среза
            </a>
          </>
        }
      />

      <FiltersBar />

      <Card className="mb-4 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            ariaLabel="Какие записи показать"
            value={scope}
            onChange={(value) => setScope(value as Scope)}
            options={[
              { value: 'upcoming', label: 'Будущие' },
              { value: 'history', label: 'Прошедшие' },
              { value: 'all', label: 'Все' },
            ]}
          />
          <div className="flex items-center gap-1">
            <span className="text-[10px] uppercase tracking-wide text-ink-faint">Риск</span>
            {RISK_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setRisk(option.value)}
                className={cn(
                  'rounded-md border px-2 py-1 text-[11px] font-medium',
                  risk === option.value
                    ? 'border-brand-200 bg-brand-50 text-brand-800'
                    : 'border-line bg-surface text-ink-muted hover:bg-slate-50',
                )}
                aria-pressed={risk === option.value}
              >
                {option.label}
                {option.value === 'high' && riskCounts ? ` (${riskCounts.high_risk})` : ''}
              </button>
            ))}
          </div>
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] text-ink"
            aria-label="Статус записи"
          >
            <option value="all">Все статусы</option>
            <option value="scheduled">Запланирована</option>
            <option value="attended">Пришёл</option>
            <option value="no_show">Неявка</option>
            <option value="cancelled">Отмена</option>
          </select>
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as Sort)}
            className="rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] text-ink"
            aria-label="Сортировка"
          >
            <option value="start_asc">Сначала ранние</option>
            <option value="start_desc">Сначала поздние</option>
            <option value="risk_desc">Риск: по убыванию</option>
            <option value="risk_asc">Риск: по возрастанию</option>
          </select>
          <div className="relative ml-auto">
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Поиск по ID записи или пациенту"
              className="w-56 rounded-lg border border-line bg-surface py-1.5 pl-7 pr-2 text-[11px] text-ink placeholder:text-ink-faint"
              aria-label="Поиск"
            />
            <svg
              className="absolute left-2 top-1.5 h-3.5 w-3.5 text-ink-faint"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              aria-hidden
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
            </svg>
          </div>
        </div>

        {riskCounts ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-line-soft pt-2 text-[11px] text-ink-muted">
            <Badge tone="neutral">Всего: {riskCounts.total}</Badge>
            <Badge tone="brand">Запланировано: {riskCounts.scheduled}</Badge>
            <Badge tone="danger">Неявки: {riskCounts.no_show}</Badge>
            <Badge tone="success">Пришли: {riskCounts.attended}</Badge>
            <Badge tone="warning">Отмены: {riskCounts.cancelled}</Badge>
            {!showRisk ? <Badge tone="warning">Прогноз недоступен</Badge> : null}
          </div>
        ) : null}
      </Card>

      {loading && !data ? (
        <div className="space-y-2">
          <Skeleton className="h-9 w-full" />
          {Array.from({ length: 6 }).map((_, index) => (
            <SkeletonCard key={index} rows={1} />
          ))}
        </div>
      ) : error && !data ? (
        <ErrorState message={error.message} code={error.code} onRetry={refresh} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          icon="🔎"
          title="Записи не найдены"
          description="По выбранным фильтрам ничего нет. Попробуйте расширить период, снять фильтр риска или изменить статус."
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setRisk('all');
                setStatus('all');
                setSearch('');
              }}
            >
              Сбросить фильтры таблицы
            </Button>
          }
        />
      ) : data ? (
        <>
          {/* desktop table */}
          <Card className="hidden overflow-hidden md:block">
            <div className="overflow-x-auto thin-scroll">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-ink-faint">
                  <tr>
                    <th className="px-3 py-2 font-medium">Запись</th>
                    <th className="px-3 py-2 font-medium">Когда</th>
                    <th className="px-3 py-2 font-medium">Врач / кабинет</th>
                    <th className="px-3 py-2 font-medium">Статус</th>
                    <th className="px-3 py-2 font-medium">Риск неявки</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => (
                    <tr
                      key={item.appointment_id}
                      className="cursor-pointer border-t border-line-soft hover:bg-slate-50/70"
                      onClick={() => setSelected(item)}
                    >
                      <td className="px-3 py-2">
                        <p className="font-mono text-[11px] font-medium text-ink">{item.appointment_id}</p>
                        <p className="text-[10px] text-ink-faint">
                          {item.patient_ref} · {item.channel_label}
                        </p>
                      </td>
                      <td className="px-3 py-2">
                        <p className="text-ink">{formatDateRu(item.scheduled_start_at)}</p>
                        <p className="text-[10px] text-ink-muted">
                          {formatTime(item.scheduled_start_at)}–{formatTime(item.scheduled_end_at)} ·{' '}
                          {formatMinutes(item.duration_minutes)}
                        </p>
                      </td>
                      <td className="px-3 py-2">
                        <p className="text-ink">{item.doctor_name}</p>
                        <p className="text-[10px] text-ink-muted">
                          {item.specialty_name} · {item.room_id} · {item.branch_name.replace('MedLine ', '')}
                        </p>
                      </td>
                      <td className="px-3 py-2">
                        <Badge
                          tone={
                            item.status === 'no_show'
                              ? 'danger'
                              : item.status === 'cancelled'
                                ? 'warning'
                                : item.status === 'attended'
                                  ? 'success'
                                  : 'info'
                          }
                        >
                          {item.status_label}
                        </Badge>
                      </td>
                      <td className="px-3 py-2">
                        {item.status === 'scheduled' ? (
                          <RiskBadge level={item.risk?.level} probability={item.risk?.probability} unavailable={!showRisk} />
                        ) : (
                          <span className="text-[11px] text-ink-faint">исход известен</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <span className="text-[11px] font-medium text-brand-700">Детали →</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-[11px] text-ink-muted">
              <span>
                Страница {data.pagination.page} из {data.pagination.pages} · найдено {data.pagination.total}
              </span>
              <div className="flex gap-1">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
                  ← Назад
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page >= data.pagination.pages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Вперёд →
                </Button>
              </div>
            </div>
          </Card>

          {/* mobile cards */}
          <div className="space-y-2 md:hidden">
            {data.items.map((item) => (
              <Card key={item.appointment_id} className="card-pad">
                <button type="button" className="w-full text-left" onClick={() => setSelected(item)}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-[11px] font-medium text-ink">{item.appointment_id}</p>
                      <p className="text-[11px] text-ink-muted">
                        {formatDateRu(item.scheduled_start_at)} · {formatTime(item.scheduled_start_at)}
                      </p>
                      <p className="text-[11px] text-ink-muted">
                        {item.doctor_name} · {item.room_id}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge tone="info">{item.status_label}</Badge>
                      {item.status === 'scheduled' ? (
                        <RiskBadge
                          level={item.risk?.level}
                          probability={item.risk?.probability}
                          unavailable={!showRisk}
                          compact
                        />
                      ) : null}
                    </div>
                  </div>
                </button>
              </Card>
            ))}
            <div className="flex items-center justify-between px-1 text-[11px] text-ink-muted">
              <span>Найдено {data.pagination.total}</span>
              <div className="flex gap-1">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
                  ←
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page >= data.pagination.pages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  →
                </Button>
              </div>
            </div>
          </div>
        </>
      ) : null}

      {/* -------------------------------------------------------------- drawer ---- */}
      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `Запись ${selected.appointment_id}` : ''}
        subtitle={
          selected
            ? `${formatDateRu(selected.scheduled_start_at)} · ${formatTime(selected.scheduled_start_at)}–${formatTime(
                selected.scheduled_end_at,
              )} · ${selected.branch_name}`
            : undefined
        }
        footer={
          selected && selected.status === 'scheduled' ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] text-ink-faint">
                Действие создаёт задачу координатору. Запись не переносится автоматически.
              </p>
              <Button
                variant="primary"
                size="sm"
                onClick={addToOutreach}
                loading={creatingTask}
                disabled={!canDo('outreach.create')}
              >
                Добавить в список обзвона
              </Button>
            </div>
          ) : (
            <p className="text-[10px] text-ink-faint">Исход визита уже известен — действие не требуется.</p>
          )
        }
      >
        {detail.loading && !detail.data ? (
          <div className="space-y-2">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : detail.error ? (
          <ErrorState message={detail.error.message} code={detail.error.code} onRetry={detail.refresh} />
        ) : selected ? (
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Риск неявки</p>
              {selected.status === 'scheduled' ? (
                <RiskPanel risk={detail.data?.risk ?? selected.risk} mlEnabled={mlEnabled} />
              ) : (
                <div className="rounded-lg border border-line bg-slate-50 p-3 text-xs text-ink-muted">
                  Исход известен: «{selected.status_label}». Модель не оценивает завершённые визиты.
                </div>
              )}
            </div>

            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Карточка записи</p>
              <div className="rounded-lg border border-line px-3 py-1">
                <KeyValue label="Пациент (синтетический)" value={selected.patient_ref} />
                <KeyValue label="Специальность" value={selected.specialty_name} />
                <KeyValue label="Врач" value={selected.doctor_name} />
                <KeyValue label="Кабинет" value={selected.room_id} />
                <KeyValue label="Канал записи" value={CHANNEL_LABELS[selected.booking_channel] ?? selected.booking_channel} />
                <KeyValue label="Тип приёма" value={selected.appointment_type === 'follow_up' ? 'Повторный' : 'Первичный'} />
                <KeyValue label="Запись создана" value={formatDateTimeRu(selected.booking_created_at)} />
                <KeyValue label="Срок до приёма" value={`${selected.lead_time_days} дн.`} />
                <KeyValue label="Напоминание" value={selected.reminder_sent ? 'Отправлено' : 'Не отправлялось'} />
                <KeyValue
                  label="Подтверждение"
                  value={selected.confirmation_status === 'confirmed' ? 'Подтверждено пациентом' : 'Не подтверждено'}
                />
                <KeyValue label="Статус" value={STATUS_LABELS[selected.status] ?? selected.status} />
              </div>
            </div>

            {detail.data ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
                  История пациента (до этой записи)
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: 'Визитов', value: detail.data.patient_history.attended },
                    { label: 'Неявок', value: detail.data.patient_history.no_shows },
                    { label: 'Отмен', value: detail.data.patient_history.cancellations },
                  ].map((item) => (
                    <div key={item.label} className="rounded-lg border border-line bg-slate-50 p-2 text-center">
                      <p className="text-[10px] uppercase text-ink-faint">{item.label}</p>
                      <p className="text-base font-semibold tabular text-ink">{item.value}</p>
                    </div>
                  ))}
                </div>
                <p className="mt-1 text-[10px] text-ink-faint">
                  Последний визит:{' '}
                  {detail.data.patient_history.last_visit
                    ? formatDateRu(detail.data.patient_history.last_visit)
                    : 'нет'}{' '}
                  · записей в филиале за день: {detail.data.day_load.branch_appointments}
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
