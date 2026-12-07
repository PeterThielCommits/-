'use client';

import { useMemo, useState } from 'react';
import { useApi } from '@/lib/useApi';
import { apiPatch, apiPost } from '@/lib/client';
import { useApp } from '@/components/providers';
import { FiltersBar } from '@/components/filters-bar';
import { PageHeader } from '@/components/page-header';
import { RiskBadge } from '@/components/risk';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  MetricCard,
  SectionCard,
  Segmented,
  Skeleton,
  cn,
} from '@/components/ui';
import type { OutreachItem } from '@/core/outreach';
import { formatDateRu, formatMinutes, formatTime } from '@/lib/time';

interface OutreachTask {
  id: string;
  appointment_id: string | null;
  patient_ref: string | null;
  branch_name: string | null;
  channel: string;
  priority: string;
  reason: string;
  status: 'open' | 'done' | 'skipped';
  created_at: string;
  scheduled_start_at: string | null;
}

interface OutreachResponse {
  items: OutreachItem[];
  scanned: number;
  model_available: boolean;
  tasks: OutreachTask[];
}

export default function OutreachPage() {
  const { filters, canDo, pushToast, mlEnabled } = useApp();
  const [onlyUnconfirmed, setOnlyUnconfirmed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [taskView, setTaskView] = useState<'open' | 'all'>('open');

  const { data, error, loading, refreshing, refresh } = useApi<OutreachResponse>(
    '/outreach',
    {
      branch: filters.branch || undefined,
      specialty: filters.specialty || undefined,
      unconfirmed: onlyUnconfirmed ? 'true' : undefined,
      limit: 20,
    },
    [filters.branch, filters.specialty, onlyUnconfirmed],
  );

  const tasks = useMemo(() => {
    const all = data?.tasks ?? [];
    return taskView === 'open' ? all.filter((task) => task.status === 'open') : all;
  }, [data, taskView]);

  const taskByAppointment = useMemo(() => {
    const map = new Map<string, OutreachTask>();
    for (const task of data?.tasks ?? []) {
      if (task.appointment_id) map.set(task.appointment_id, task);
    }
    return map;
  }, [data]);

  const createTask = async (item: OutreachItem) => {
    setBusyId(item.appointment_id);
    try {
      const result = await apiPost<{ created: number; skipped: number }>('/outreach', {
        appointment_ids: [item.appointment_id],
      });
      pushToast({
        tone: result.created > 0 ? 'success' : 'info',
        title: result.created > 0 ? 'Задача на обзвон создана' : 'Задача уже была создана',
        description: `${item.patient_ref} · ${formatDateRu(item.scheduled_start_at)} ${formatTime(item.scheduled_start_at)}`,
      });
      refresh();
    } catch (caught) {
      pushToast({ tone: 'error', title: 'Ошибка', description: caught instanceof Error ? caught.message : '' });
    } finally {
      setBusyId(null);
    }
  };

  const closeTask = async (task: OutreachTask, outcome: 'confirmed' | 'no_answer' | 'refused') => {
    setBusyId(task.id);
    try {
      const result = await apiPatch<{ appointment_confirmed: boolean; audit_event_id: string }>('/outreach', {
        task_id: task.id,
        status: outcome === 'no_answer' ? 'skipped' : 'done',
        outcome,
      });
      pushToast({
        tone: outcome === 'confirmed' ? 'success' : 'info',
        title:
          outcome === 'confirmed'
            ? 'Пациент подтвердил приём'
            : outcome === 'refused'
              ? 'Пациент отказался'
              : 'Не дозвонились',
        description: result.appointment_confirmed
          ? 'Подтверждение записано в карточку — риск пересчитан. Решение зафиксировано в журнале аудита.'
          : `Результат звонка сохранён. Событие аудита ${result.audit_event_id}.`,
      });
      refresh();
    } catch (caught) {
      pushToast({ tone: 'error', title: 'Не удалось закрыть задачу', description: caught instanceof Error ? caught.message : '' });
    } finally {
      setBusyId(null);
    }
  };

  const openTasks = (data?.tasks ?? []).filter((task) => task.status === 'open');
  const highRisk = data?.items.filter((item) => item.level === 'high').length ?? 0;
  const avgRisk = data?.items.length
    ? data.items.reduce((sum, item) => sum + item.probability, 0) / data.items.length
    : 0;
  const expectedGain = data?.items.length
    ? data.items.reduce((sum, item) => sum + (item.expected_probability_after ?? item.probability), 0) /
      data.items.length
    : 0;

  return (
    <div>
      <PageHeader
        title="Обзвон и подтверждение"
        description="Приоритизированный список пациентов с высоким риском неявки: кому звонить первым и какой эффект даст подтверждение."
        actions={
          <Button variant="secondary" size="sm" onClick={refresh} loading={refreshing}>
            Обновить
          </Button>
        }
      />

      <FiltersBar />

      {!mlEnabled ? (
        <Card className="mb-3 border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
          ML-модуль отключён: список обзвона строится по эвристике (срок записи и история неявок), без вероятностей.
        </Card>
      ) : null}

      {data ? (
        <div className="mb-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="В приоритете"
            value={String(data.items.length)}
            unit={`из ${data.scanned} будущих записей`}
            hint="Записи с наибольшим риском неявки на ближайшие 14 дней."
            tone={highRisk > 0 ? 'bad' : 'good'}
            icon="📞"
          />
          <MetricCard
            label="С высоким риском"
            value={String(highRisk)}
            unit={`средняя вероятность ${(avgRisk * 100).toFixed(0)}%`}
            hint="Категория «высокий» — вероятность неявки выше порога модели для высокой категории."
            tone={highRisk > 0 ? 'warn' : 'good'}
            icon="⚠️"
          />
          <MetricCard
            label="Эффект звонка"
            value={`${(avgRisk * 100).toFixed(0)}% → ${(expectedGain * 100).toFixed(0)}%`}
            unit="средний риск до и после подтверждения"
            hint="Оценка модели: подтверждение приёма — самый сильный фактор снижения риска (коэффициент модели)."
            tone="good"
            icon="📉"
          />
          <MetricCard
            label="Открытые задачи"
            value={String(openTasks.length)}
            unit="ждут результата звонка"
            hint="Задачи создаёт координатор. Пока задача открыта, запись остаётся в списке приоритета."
            tone={openTasks.length > 0 ? 'warn' : 'good'}
            icon="📋"
          />
        </div>
      ) : null}

      <Card className="mb-3 flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <label className="flex items-center gap-2 text-[11px] text-ink-muted">
          <input
            type="checkbox"
            checked={onlyUnconfirmed}
            onChange={(event) => setOnlyUnconfirmed(event.target.checked)}
          />
          Только без подтверждения
        </label>
        <p className="text-[11px] text-ink-faint">
          Решение о звонке принимает координатор; система не звонит и не отменяет записи автоматически.
        </p>
      </Card>

      {loading && !data ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-16 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <ErrorState message={error.message} code={error.code} onRetry={refresh} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          icon="✅"
          title="Нет записей, требующих звонка"
          description="В выбранном срезе нет будущих записей с повышенным риском. Это хорошая новость — но проверьте другой филиал."
        />
      ) : data ? (
        <SectionCard
          title="Список обзвона"
          subtitle="Отсортировано по вероятности неявки. Сначала — где звонок даст наибольший эффект."
          contentClassName="px-0"
        >
          <div className="overflow-x-auto thin-scroll">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-ink-faint">
                <tr>
                  <th className="px-3 py-1.5 font-medium">Риск</th>
                  <th className="px-3 py-1.5 font-medium">Пациент / запись</th>
                  <th className="px-3 py-1.5 font-medium">Когда</th>
                  <th className="px-3 py-1.5 font-medium">Почему</th>
                  <th className="px-3 py-1.5 font-medium">Действие</th>
                  <th className="px-3 py-1.5 font-medium">Задача</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => {
                  const task = taskByAppointment.get(item.appointment_id);
                  return (
                    <tr key={item.appointment_id} className="border-t border-line-soft align-top">
                      <td className="px-3 py-2">
                        <RiskBadge level={item.level} probability={item.probability} unavailable={!mlEnabled} />
                        <p className="mt-1 text-[10px] text-ink-faint">
                          после звонка ≈ {((item.expected_probability_after ?? item.probability) * 100).toFixed(0)}%
                        </p>
                      </td>
                      <td className="px-3 py-2">
                        <p className="font-mono text-[10px] text-ink-soft">{item.patient_ref}</p>
                        <p className="text-[10px] text-ink-faint">{item.appointment_id}</p>
                        <p className="text-[10px] text-ink-muted">
                          {item.specialty_name} · {item.branch_name.replace('MedLine ', '')}
                        </p>
                      </td>
                      <td className="px-3 py-2">
                        <p className="text-ink">{formatDateRu(item.scheduled_start_at)}</p>
                        <p className="text-[10px] text-ink-muted">
                          {formatTime(item.scheduled_start_at)} · {formatMinutes(item.duration_minutes)}
                        </p>
                        <p className="text-[10px] text-ink-faint">записан за {item.lead_time_days} дн.</p>
                      </td>
                      <td className="max-w-[280px] px-3 py-2">
                        <p className="text-[10px] leading-snug text-ink-muted">{item.top_factor}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Badge tone={item.confirmation_status === 'confirmed' ? 'success' : 'warning'}>
                            {item.confirmation_status === 'confirmed' ? 'подтверждён' : 'не подтверждён'}
                          </Badge>
                          <Badge tone={item.reminder_sent ? 'info' : 'neutral'}>
                            {item.reminder_sent ? 'напоминание отправлено' : 'без напоминания'}
                          </Badge>
                        </div>
                      </td>
                      <td className="max-w-[180px] px-3 py-2">
                        <p className="text-[10px] leading-snug text-ink-soft">{item.suggested_action}</p>
                      </td>
                      <td className="px-3 py-2">
                        {task && task.status === 'open' ? (
                          <div className="flex flex-col gap-1">
                            <Button
                              size="sm"
                              variant="success"
                              loading={busyId === task.id}
                              onClick={() => closeTask(task, 'confirmed')}
                            >
                              Подтвердил
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={busyId === task.id}
                              onClick={() => closeTask(task, 'no_answer')}
                            >
                              Не дозвонились
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              loading={busyId === task.id}
                              onClick={() => closeTask(task, 'refused')}
                            >
                              Отказался
                            </Button>
                          </div>
                        ) : task ? (
                          <Badge tone={task.status === 'done' ? 'success' : 'neutral'}>
                            {task.status === 'done' ? 'закрыта: дозвонились' : 'закрыта: не дозвонились'}
                          </Badge>
                        ) : (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={!canDo('outreach.create')}
                            loading={busyId === item.appointment_id}
                            onClick={() => createTask(item)}
                          >
                            Создать задачу
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      ) : null}

      <SectionCard
        className="mt-3"
        title="Задачи на обзвон"
        subtitle="Каждое закрытие задачи фиксируется в журнале аудита с результатом звонка."
        action={
          <Segmented
            ariaLabel="Какие задачи показать"
            value={taskView}
            onChange={(value) => setTaskView(value as 'open' | 'all')}
            options={[
              { value: 'open', label: `Открытые (${openTasks.length})` },
              { value: 'all', label: 'Все' },
            ]}
          />
        }
        contentClassName="px-0"
      >
        {tasks.length === 0 ? (
          <EmptyState
            icon="📭"
            title="Задач нет"
            description="Создайте задачу из списка обзвона — она появится здесь и будет доступна всем координаторам."
          />
        ) : (
          <div className="overflow-x-auto thin-scroll">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-ink-faint">
                <tr>
                  <th className="px-3 py-1.5 font-medium">Задача</th>
                  <th className="px-3 py-1.5 font-medium">Пациент</th>
                  <th className="px-3 py-1.5 font-medium">Приём</th>
                  <th className="px-3 py-1.5 font-medium">Приоритет</th>
                  <th className="px-3 py-1.5 font-medium">Статус</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id} className="border-t border-line-soft">
                    <td className="px-3 py-1.5">
                      <p className="font-mono text-[10px] text-ink-soft">{task.id}</p>
                      <p className="text-[10px] text-ink-faint">{task.reason.slice(0, 90)}</p>
                    </td>
                    <td className="px-3 py-1.5 text-ink-muted">
                      {task.patient_ref ?? '—'}
                      <span className="block text-[10px] text-ink-faint">{task.branch_name ?? ''}</span>
                    </td>
                    <td className="px-3 py-1.5 text-ink-muted">
                      {task.scheduled_start_at
                        ? `${formatDateRu(task.scheduled_start_at)} ${formatTime(task.scheduled_start_at)}`
                        : '—'}
                    </td>
                    <td className="px-3 py-1.5">
                      <Badge tone={task.priority === 'high' ? 'danger' : task.priority === 'medium' ? 'warning' : 'neutral'}>
                        {task.priority === 'high' ? 'высокий' : task.priority === 'medium' ? 'средний' : 'низкий'}
                      </Badge>
                    </td>
                    <td className="px-3 py-1.5">
                      <span
                        className={cn(
                          'text-[10px] font-medium',
                          task.status === 'open' ? 'text-amber-700' : 'text-ink-muted',
                        )}
                      >
                        {task.status === 'open' ? 'открыта' : task.status === 'done' ? 'выполнена' : 'пропущена'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
