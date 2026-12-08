'use client';

import { useMemo, useState } from 'react';
import { useApi } from '@/lib/useApi';
import { apiPost } from '@/lib/client';
import { useApp } from '@/components/providers';
import { FiltersBar } from '@/components/filters-bar';
import { PageHeader } from '@/components/page-header';
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  ErrorState,
  MetricCard,
  SectionCard,
  Segmented,
  Skeleton,
  cn,
} from '@/components/ui';
import type { RecommendationItem, RecommendationStats } from '@/core/recommendations';
import { ACCEPT_REASONS, REJECTION_REASONS } from '@/core/config';
import { formatDateRu, formatMinutes, formatTime, weekdayShortRu } from '@/lib/time';

type StatusTab = 'pending' | 'accepted' | 'rejected' | 'all';

interface ListResponse {
  items: RecommendationItem[];
  status: string;
  counts: { returned: number; pending: number; accepted: number; rejected: number; expired: number; total: number };
  stats: RecommendationStats;
}

const STATUS_META: Record<string, { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }> = {
  pending: { label: 'Ожидает решения', tone: 'warning' },
  accepted: { label: 'Подтверждена', tone: 'success' },
  rejected: { label: 'Отклонена', tone: 'danger' },
  expired: { label: 'Просрочена', tone: 'neutral' },
};

export default function RecommendationsPage() {
  const { filters, canDo, role, pushToast, meta } = useApp();
  const [status, setStatus] = useState<StatusTab>('pending');
  const [generating, setGenerating] = useState(false);
  const [decisionTarget, setDecisionTarget] = useState<RecommendationItem | null>(null);
  const [decisionAction, setDecisionAction] = useState<'accept' | 'reject'>('accept');
  const [reasonCode, setReasonCode] = useState<string>('confirmed_by_phone');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [narrative, setNarrative] = useState<string | null>(null);
  const [narrativeLoading, setNarrativeLoading] = useState(false);

  const { data, error, loading, refreshing, refresh } = useApi<ListResponse>(
    '/recommendations',
    { status },
    [status],
  );

  const canDecide = canDo('decide.recommendation');

  const stats = data?.stats;
  const items = data?.items ?? [];

  const matchingFilters = useMemo(() => {
    if (!filters.branch && !filters.specialty) return items;
    return items.filter(
      (item) =>
        (!filters.branch || item.slot.branch_id === filters.branch) &&
        (!filters.specialty || item.slot.specialty === filters.specialty),
    );
  }, [items, filters.branch, filters.specialty]);

  const generate = async () => {
    setGenerating(true);
    try {
      const result = await apiPost<{ created: number; scanned: { slots: number; waitlist: number } }>(
        '/recommendations/generate',
        { limit: 8 },
      );
      pushToast({
        tone: result.created > 0 ? 'success' : 'info',
        title: result.created > 0 ? `Сформировано рекомендаций: ${result.created}` : 'Новых рекомендаций нет',
        description:
          result.created > 0
            ? `Проверено ${result.scanned.slots} свободных слотов и ${result.scanned.waitlist} заявок листа ожидания. Все 6 жёстких ограничений проверены.`
            : 'Все подходящие пары «заявка — слот» уже предложены. Измените фильтры или дождитесь новых отмен.',
      });
      setStatus('pending');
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

  const openDecision = (item: RecommendationItem, action: 'accept' | 'reject') => {
    setDecisionTarget(item);
    setDecisionAction(action);
    setReasonCode(action === 'accept' ? ACCEPT_REASONS[0].code : REJECTION_REASONS[0].code);
    setComment('');
  };

  const submitDecision = async () => {
    if (!decisionTarget) return;
    setSubmitting(true);
    try {
      const result = await apiPost<{
        status: string;
        appointment_id: string | null;
        audit_event_id: string;
        message: string;
      }>(`/recommendations/${decisionTarget.id}/decision`, {
        action: decisionAction,
        reason_code: reasonCode,
        reason: comment.trim() || undefined,
      });
      pushToast({
        tone: 'success',
        title: decisionAction === 'accept' ? 'Запись создана' : 'Рекомендация отклонена',
        description: `${result.message}${result.appointment_id ? ` Запись: ${result.appointment_id}.` : ''} Событие аудита: ${result.audit_event_id}.`,
      });
      setDecisionTarget(null);
      refresh();
    } catch (caught) {
      pushToast({
        tone: 'error',
        title: 'Решение не применено',
        description: caught instanceof Error ? caught.message : 'Неизвестная ошибка',
      });
    } finally {
      setSubmitting(false);
    }
  };

  /** P2: LLM-style manager summary. Uses the deterministic local summariser — no external calls. */
  const buildNarrative = async () => {
    setNarrativeLoading(true);
    try {
      const result = await apiPost<{ summary: string }>('/recommendations/summary', {
        items: matchingFilters.map((item) => ({
          id: item.id,
          slot: {
            start_at: item.slot.start_at,
            specialty_name: item.slot.specialty_name,
            branch_name: item.slot.branch_name,
            doctor_name: item.slot.doctor_name,
          },
          candidate: { waiting_days: item.candidate.waiting_days, urgency: item.candidate.urgency },
          expected_effect: item.expected_effect,
        })),
        pending: stats?.counts.pending ?? 0,
      });
      setNarrative(result.summary);
    } catch (caught) {
      pushToast({
        tone: 'error',
        title: 'Резюме недоступно',
        description: caught instanceof Error ? caught.message : 'Неизвестная ошибка',
      });
    } finally {
      setNarrativeLoading(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Рекомендации по слотам"
        description="Система предлагает пары «заявка листа ожидания — свободный слот», проверяя 6 жёстких ограничений. Решение принимает человек."
        badge={
          <Badge tone="info">
            Роль: {role === 'coordinator' ? 'координатор' : role === 'branch_manager' ? 'управляющий' : role === 'ops_director' ? 'директор' : 'техадмин'}
          </Badge>
        }
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={refresh} loading={refreshing}>
              Обновить
            </Button>
            <Button variant="primary" size="sm" onClick={generate} loading={generating} disabled={!canDo('view.recommendations')}>
              Сформировать рекомендации
            </Button>
          </>
        }
      />

      <FiltersBar />

      <Card className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-brand-100 bg-brand-50/50 px-3 py-2">
        <p className="text-[11px] font-semibold text-brand-900">Человек в контуре решения</p>
        <p className="text-[11px] text-brand-800">
          До подтверждения координатором в базе <span className="font-semibold">ничего не меняется</span>: слот остаётся
          свободным, лист ожидания — прежним. Каждое решение попадает в неизменяемый журнал аудита.
        </p>
      </Card>

      {stats ? (
        <div className="mb-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Ожидают решения"
            value={String(stats.counts.pending)}
            unit={`всего рекомендаций: ${stats.counts.total}`}
            hint="Рекомендации в статусе pending. Пока решение не принято, данные клиники не изменяются."
            tone={stats.counts.pending > 0 ? 'warn' : 'good'}
            icon="⏳"
          />
          <MetricCard
            label="Подтверждено"
            value={String(stats.counts.accepted)}
            unit={`отклонено: ${stats.counts.rejected}`}
            hint="Подтверждённые рекомендации превратились в реальные записи с записью в журнале аудита."
            tone="good"
            icon="✅"
          />
          <MetricCard
            label="Добавлено времени"
            value={formatMinutes(stats.accepted_effect.added_minutes)}
            unit={`${stats.accepted_effect.appointments} записей`}
            hint="Суммарная длительность визитов, добавленных в расписание после подтверждения."
            tone="brand"
            icon="⏱"
          />
          <MetricCard
            label="Средний прирост загрузки"
            value={`+${stats.accepted_effect.avg_delta_pp.toFixed(1)} п.п.`}
            unit={`среднее ожидание ${stats.accepted_effect.avg_waiting_days.toFixed(0)} дн.`}
            hint="Утилизация смены врача до и после постановки пациента из листа ожидания."
            tone="good"
            icon="📈"
          />
        </div>
      ) : null}

      <Card className="mb-3 flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <Segmented
          ariaLabel="Статус рекомендаций"
          value={status}
          onChange={(value) => setStatus(value as StatusTab)}
          options={[
            { value: 'pending', label: `Ожидают${data ? ` (${data.counts.pending})` : ''}` },
            { value: 'accepted', label: `Принятые${data ? ` (${data.counts.accepted})` : ''}` },
            { value: 'rejected', label: `Отклонённые${data ? ` (${data.counts.rejected})` : ''}` },
            { value: 'all', label: 'Все' },
          ]}
        />
        <div className="flex gap-1">
          <Button size="sm" variant="secondary" onClick={buildNarrative} loading={narrativeLoading} disabled={matchingFilters.length === 0}>
            Резюме для руководителя
          </Button>
        </div>
      </Card>

      {narrative ? (
        <Card className="mb-3 border-brand-100 bg-white px-3 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[11px] font-semibold text-ink">Сводка по текущим рекомендациям</p>
            <button
              type="button"
              className="text-[10px] text-ink-faint hover:text-ink"
              onClick={() => setNarrative(null)}
            >
              Скрыть
            </button>
          </div>
          <p className="mt-1 whitespace-pre-line text-[11px] leading-relaxed text-ink-muted">{narrative}</p>
          <p className="mt-1 text-[10px] text-ink-faint">
            Сводка собрана детерминированным суммаризатором по текущим данным (без внешних LLM-вызовов): числа совпадают
            с карточками выше.
          </p>
        </Card>
      ) : null}

      {loading && !data ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-40 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <ErrorState message={error.message} code={error.code} onRetry={refresh} />
      ) : matchingFilters.length === 0 ? (
        <EmptyState
          icon="🧩"
          title={status === 'pending' ? 'Нет рекомендаций, ожидающих решения' : 'В этом статусе рекомендаций нет'}
          description={
            status === 'pending'
              ? 'Сформируйте новую пачку: система проверит свободные слоты и лист ожидания и предложит безопасные пары.'
              : 'Переключитесь на вкладку «Ожидают» или сформируйте новые рекомендации.'
          }
          action={
            <Button variant="primary" size="sm" onClick={generate} loading={generating}>
              Сформировать рекомендации
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {matchingFilters.map((item) => {
            const effect = item.expected_effect;
            const passed = item.constraints_checked.filter((check) => check.passed).length;
            const allPassed = passed === item.constraints_checked.length;
            const statusMeta = STATUS_META[item.status] ?? STATUS_META.pending;
            return (
              <Card key={item.id} className="overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line-soft bg-slate-50/60 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                    <span className="font-mono text-[10px] text-ink-faint">{item.id}</span>
                    <Badge tone={allPassed ? 'success' : 'danger'}>
                      Ограничения {passed}/{item.constraints_checked.length}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] text-ink-faint">
                    <span>Скор {Math.round(item.score * 100)}/100</span>
                    <span>·</span>
                    <span>Модель {item.model_version ?? '—'}</span>
                  </div>
                </div>

                <div className="grid gap-3 px-3 py-3 lg:grid-cols-[1.1fr_1.2fr_0.9fr]">
                  {/* slot */}
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Предлагаемый слот</p>
                    <p className="mt-1 text-sm font-semibold text-ink">
                      {formatDateRu(item.slot.start_at)} · {formatTime(item.slot.start_at)}–{formatTime(item.slot.end_at)}
                    </p>
                    <p className="text-[11px] text-ink-muted">
                      {weekdayShortRu(item.slot.start_at.slice(0, 10))} · {formatMinutes(item.slot.duration_minutes)}
                    </p>
                    <p className="mt-1 text-[11px] text-ink-soft">
                      {item.slot.specialty_name} · {item.slot.branch_name.replace('MedLine ', '')}
                    </p>
                    <p className="text-[11px] text-ink-muted">
                      {item.slot.doctor_name} · каб. {item.slot.room_id}
                    </p>
                  </div>

                  {/* candidate */}
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">
                      Заявка листа ожидания
                    </p>
                    <p className="mt-1 text-[11px] text-ink">
                      {item.candidate.entry_id} · {item.candidate.patient_ref}
                    </p>
                    <p className="text-[11px] text-ink-muted">
                      Ожидает <span className="font-semibold text-ink-soft">{item.candidate.waiting_days} дн.</span> · нужен
                      приём {formatMinutes(item.candidate.required_duration_minutes)}
                    </p>
                    <p className="text-[11px] text-ink-muted">
                      Срочность: {item.candidate.urgency === 'high' ? 'высокая' : item.candidate.urgency === 'medium' ? 'средняя' : 'плановая'} ·
                      предпочтение: {item.candidate.preferred_window === 'morning' ? 'утро' : item.candidate.preferred_window === 'afternoon' ? 'день' : 'любое'}
                    </p>
                    <p className="mt-1 line-clamp-3 text-[10px] leading-relaxed text-ink-faint">{item.rationale}</p>
                  </div>

                  {/* effect + actions */}
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Эффект</p>
                    <div className="mt-1 flex items-baseline gap-1 text-[11px] text-ink-muted">
                      <span className="tabular">{(effect.utilization_before * 100).toFixed(0)}%</span>
                      <span aria-hidden>→</span>
                      <span className="tabular font-semibold text-emerald-700">
                        {(effect.utilization_after * 100).toFixed(0)}%
                      </span>
                      <Badge tone="success">+{effect.delta_pp.toFixed(1)} п.п.</Badge>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-line-soft">
                      <div
                        className="h-full bg-emerald-400"
                        style={{ width: `${Math.min(100, effect.utilization_after * 100)}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[10px] text-ink-faint">
                      смена {formatMinutes(effect.available_minutes)} · добавка {formatMinutes(effect.slot_minutes)}
                    </p>

                    {item.status === 'pending' ? (
                      <div className="mt-2 flex gap-1.5">
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={!canDecide}
                          onClick={() => openDecision(item, 'accept')}
                        >
                          Подтвердить
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!canDecide}
                          onClick={() => openDecision(item, 'reject')}
                        >
                          Отклонить
                        </Button>
                      </div>
                    ) : (
                      <p className="mt-2 text-[10px] text-ink-faint">
                        Решение: {item.decided_at ? `${formatDateRu(item.decided_at)} ${formatTime(item.decided_at)}` : '—'}
                        {item.appointment_id ? ` · запись ${item.appointment_id}` : ''}
                      </p>
                    )}
                    {!canDecide ? (
                      <p className="mt-1 text-[10px] text-amber-800">
                        Роль «{role}» не может подтверждать. Переключите роль в левом меню.
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="border-t border-line-soft px-3 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">
                    Проверка жёстких ограничений
                  </p>
                  <ul className="mt-1 grid gap-x-4 gap-y-1 md:grid-cols-2 xl:grid-cols-3">
                    {item.constraints_checked.map((check) => (
                      <li key={check.code} className="flex items-start gap-1.5 text-[10px]">
                        <span
                          className={cn(
                            'mt-0.5 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white',
                            check.passed ? 'bg-emerald-500' : 'bg-rose-500',
                          )}
                          aria-hidden
                        >
                          {check.passed ? '✓' : '✕'}
                        </span>
                        <span className="text-ink-muted">
                          <span className="text-ink-soft">{check.label}.</span> {check.detail}
                          <span className="sr-only">{check.passed ? ' — выполнено' : ' — не выполнено'}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* ------------------------------------------------------- decision drawer --- */}
      <Drawer
        open={Boolean(decisionTarget)}
        onClose={() => setDecisionTarget(null)}
        title={decisionAction === 'accept' ? 'Подтвердить запись' : 'Отклонить рекомендацию'}
        subtitle={
          decisionTarget
            ? `${decisionTarget.slot.specialty_name} · ${formatDateRu(decisionTarget.slot.start_at)} ${formatTime(
                decisionTarget.slot.start_at,
              )} · ${decisionTarget.slot.branch_name.replace('MedLine ', '')}`
            : undefined
        }
        footer={
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] text-ink-faint">
              Действие будет записано в журнал аудита с вашей ролью и причиной.
            </p>
            <div className="flex gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => setDecisionTarget(null)}>
                Отмена
              </Button>
              <Button
                size="sm"
                variant={decisionAction === 'accept' ? 'primary' : 'danger'}
                onClick={submitDecision}
                loading={submitting}
              >
                {decisionAction === 'accept' ? 'Подтвердить и создать запись' : 'Отклонить'}
              </Button>
            </div>
          </div>
        }
      >
        {decisionTarget ? (
          <div className="space-y-4">
            <SectionCard
              title="Что произойдёт"
              subtitle={
                decisionAction === 'accept'
                  ? 'Будет создана запись на приём, слот станет занятым, заявка листа ожидания закроется.'
                  : 'Ничего не изменится в расписании; заявка вернётся в активный список ожидания.'
              }
              className="border-0 shadow-none"
            >
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <p className="text-ink-faint">Пациент</p>
                  <p className="text-ink">{decisionTarget.candidate.patient_ref}</p>
                </div>
                <div>
                  <p className="text-ink-faint">Ожидание</p>
                  <p className="text-ink">{decisionTarget.candidate.waiting_days} дн.</p>
                </div>
                <div>
                  <p className="text-ink-faint">Врач</p>
                  <p className="text-ink">{decisionTarget.slot.doctor_name}</p>
                </div>
                <div>
                  <p className="text-ink-faint">Кабинет</p>
                  <p className="text-ink">{decisionTarget.slot.room_id}</p>
                </div>
              </div>
            </SectionCard>

            <div>
              <p className="mb-1.5 text-[11px] font-semibold text-ink">Причина (обязательна)</p>
              <div className="space-y-1">
                {(decisionAction === 'accept' ? ACCEPT_REASONS : REJECTION_REASONS).map((reason) => (
                  <label
                    key={reason.code}
                    className={cn(
                      'flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]',
                      reasonCode === reason.code
                        ? 'border-brand-200 bg-brand-50/60 text-brand-900'
                        : 'border-line text-ink-muted hover:bg-slate-50',
                    )}
                  >
                    <input
                      type="radio"
                      name="reason"
                      className="mt-0.5"
                      checked={reasonCode === reason.code}
                      onChange={() => setReasonCode(reason.code)}
                    />
                    <span>{reason.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-ink" htmlFor="decision-comment">
                Комментарий (необязательно)
              </label>
              <textarea
                id="decision-comment"
                value={comment}
                onChange={(event) => setComment(event.target.value.slice(0, 400))}
                rows={3}
                placeholder="Например: пациент подтвердил время по телефону, предупредил об опоздании на 10 минут"
                className="w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] text-ink placeholder:text-ink-faint"
              />
              <p className="mt-0.5 text-right text-[10px] text-ink-faint">{comment.length}/400</p>
            </div>

            {meta ? (
              <p className="rounded-md bg-slate-50 p-2 text-[10px] leading-relaxed text-ink-muted">
                Время решения: {formatDateRu(meta.platform.demo_now)} {formatTime(meta.platform.demo_now)} (демо-часы
                зафиксированы) · роль: {role}
              </p>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
