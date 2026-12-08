'use client';

import { useState } from 'react';
import { useApi } from '@/lib/useApi';
import { useApp } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  ErrorState,
  KeyValue,
  MetricCard,
  SectionCard,
  Skeleton,
  cn,
} from '@/components/ui';
import { DEMO_ROLES, ROLE_LABELS } from '@/core/config';
import { formatDateRu, formatDateTimeRu, formatTime } from '@/lib/time';
import { downloadCsv } from '@/lib/csv';

interface AuditItem {
  id: string;
  created_at: string;
  actor_role: string;
  actor_label: string;
  action: string;
  action_label: string;
  reason_code: string | null;
  reason_label: string | null;
  reason: string | null;
  entity_type: string;
  entity_id: string | null;
  recommendation_id: string | null;
  payload: Record<string, unknown> | null;
  context: Record<string, unknown> | null;
}

interface AuditResponse {
  items: AuditItem[];
  stats: Record<string, number>;
  total: number;
}

const ACTION_TONES: Record<string, 'success' | 'danger' | 'info' | 'warning' | 'neutral'> = {
  accept: 'success',
  reject: 'danger',
  generate: 'info',
  outreach: 'warning',
  outreach_done: 'success',
  outreach_skipped: 'neutral',
  seed: 'neutral',
  ml_toggle: 'neutral',
};

export default function AuditPage() {
  const { pushToast } = useApp();
  const [action, setAction] = useState('all');
  const [role, setRole] = useState('all');
  const [selected, setSelected] = useState<AuditItem | null>(null);

  const { data, error, loading, refreshing, refresh } = useApi<AuditResponse>(
    '/audit',
    { limit: 100, action: action === 'all' ? undefined : action, role: role === 'all' ? undefined : role },
    [action, role],
  );

  const exportCsv = () => {
    if (!data) return;
    downloadCsv(
      'medflow-audit-log.csv',
      data.items.map((item) => ({
        id: item.id,
        created_at: item.created_at,
        action: item.action,
        action_label: item.action_label,
        entity_type: item.entity_type,
        entity_id: item.entity_id ?? '',
        recommendation_id: item.recommendation_id ?? '',
        reason_code: item.reason_code ?? '',
        reason: item.reason ?? '',
        actor_role: item.actor_role,
        payload: item.payload ? JSON.stringify(item.payload) : '',
      })),
    );
    pushToast({ tone: 'success', title: 'CSV выгружен', description: 'Журнал аудита сохранён.' });
  };

  const statsEntries = data ? Object.entries(data.stats).sort((a, b) => b[1] - a[1]) : [];
  const decisions = (data?.stats.accept ?? 0) + (data?.stats.reject ?? 0);

  return (
    <div>
      <PageHeader
        title="Журнал аудита"
        description="Неизменяемый след каждого решения: кто, когда, что и почему. Записи создаются в той же транзакции, что и изменение данных."
        badge={<Badge tone="success">append-only</Badge>}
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

      <div className="mb-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Всего событий"
          value={String(data?.total ?? 0)}
          unit="в журнале"
          hint="Каждое изменение расписания или решения по рекомендации создаёт событие."
          icon="🗂"
        />
        <MetricCard
          label="Решения по рекомендациям"
          value={String(decisions)}
          unit={`${data?.stats.accept ?? 0} подтверждено · ${data?.stats.reject ?? 0} отклонено`}
          hint="Подтверждение/отклонение невозможно без записи в журнал: транзакция атомарна."
          tone="brand"
          icon="✅"
        />
        <MetricCard
          label="Звонки пациентам"
          value={String((data?.stats.outreach_done ?? 0) + (data?.stats.outreach_skipped ?? 0))}
          unit="закрытых задач обзвона"
          hint="Результат звонка фиксируется с причиной: подтвердил, отказался, не дозвонились."
          icon="📞"
        />
        <MetricCard
          label="Генерации предложений"
          value={String(data?.stats.generate ?? 0)}
          unit="запусков движка"
          hint="Сколько раз запускался движок рекомендаций, и с каким результатом."
          icon="⚙️"
        />
      </div>

      <Card className="mb-3 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] uppercase tracking-wide text-ink-faint">Действие</span>
          <select
            value={action}
            onChange={(event) => setAction(event.target.value)}
            className="rounded-lg border border-line bg-surface px-2 py-1 text-[11px] text-ink"
            aria-label="Фильтр по действию"
          >
            <option value="all">Все действия</option>
            <option value="accept">Подтверждение</option>
            <option value="reject">Отклонение</option>
            <option value="generate">Генерация</option>
            <option value="outreach">Задача на обзвон</option>
            <option value="outreach_done">Звонок выполнен</option>
            <option value="outreach_skipped">Звонок не удался</option>
          </select>
          <span className="ml-2 text-[10px] uppercase tracking-wide text-ink-faint">Роль</span>
          <select
            value={role}
            onChange={(event) => setRole(event.target.value)}
            className="rounded-lg border border-line bg-surface px-2 py-1 text-[11px] text-ink"
            aria-label="Фильтр по роли"
          >
            <option value="all">Все роли</option>
            {DEMO_ROLES.map((demoRole) => (
              <option key={demoRole} value={demoRole}>
                {ROLE_LABELS[demoRole].ru}
              </option>
            ))}
          </select>
          <div className="ml-auto flex flex-wrap gap-1">
            {statsEntries.slice(0, 5).map(([key, value]) => (
              <Badge key={key} tone={ACTION_TONES[key] ?? 'neutral'}>
                {key}: {value}
              </Badge>
            ))}
          </div>
        </div>
      </Card>

      {loading && !data ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <ErrorState message={error.message} code={error.code} onRetry={refresh} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          icon="📜"
          title="Событий пока нет"
          description="Журнал наполняется автоматически: сгенерируйте рекомендацию, подтвердите её или закройте задачу обзвона."
        />
      ) : data ? (
        <SectionCard
          title="События"
          subtitle="Свежие сверху. Нажмите на строку, чтобы увидеть полный технический контекст события."
          contentClassName="px-0"
        >
          <div className="overflow-x-auto thin-scroll">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-ink-faint">
                <tr>
                  <th className="px-3 py-1.5 font-medium">Когда</th>
                  <th className="px-3 py-1.5 font-medium">Действие</th>
                  <th className="px-3 py-1.5 font-medium">Объект</th>
                  <th className="px-3 py-1.5 font-medium">Причина</th>
                  <th className="px-3 py-1.5 font-medium">Кто</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr
                    key={item.id}
                    className="cursor-pointer border-t border-line-soft hover:bg-slate-50/70"
                    onClick={() => setSelected(item)}
                  >
                    <td className="px-3 py-1.5 text-ink-muted">
                      <span className="block">{formatDateRu(item.created_at)}</span>
                      <span className="block text-[10px] text-ink-faint">{formatTime(item.created_at)}</span>
                    </td>
                    <td className="px-3 py-1.5">
                      <Badge tone={ACTION_TONES[item.action] ?? 'neutral'}>{item.action_label}</Badge>
                      <span className="mt-0.5 block font-mono text-[9px] text-ink-faint">{item.id}</span>
                    </td>
                    <td className="px-3 py-1.5">
                      <span className="block text-ink-soft">
                        {item.entity_type === 'recommendation'
                          ? 'Рекомендация'
                          : item.entity_type === 'outreach'
                            ? 'Задача обзвона'
                            : item.entity_type}
                      </span>
                      <span className="block font-mono text-[10px] text-ink-faint">{item.entity_id ?? '—'}</span>
                    </td>
                    <td className="px-3 py-1.5 text-ink-muted">
                      <span className="text-ink-muted">{item.reason_label ?? item.reason_code ?? '—'}</span>
                      {item.reason ? (
                        <span className="block text-[10px] italic text-ink-faint">«{item.reason}»</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-1.5">
                      <span className="text-ink-muted">{item.actor_label}</span>
                      <span className="block font-mono text-[10px] text-ink-faint">{item.actor_role}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      ) : null}

      <Card className="mt-3 bg-slate-50/70 px-3 py-2">
        <p className="text-[11px] font-semibold text-ink-soft">Гарантии журнала</p>
        <ul className="mt-1 space-y-0.5 text-[11px] leading-relaxed text-ink-muted">
          <li>• В API нет операций UPDATE/DELETE для журнала: записи только добавляются.</li>
          <li>• Событие пишется в той же транзакции, что и изменение расписания: «полуприменённых» решений не бывает.</li>
          <li>• В событии фиксируются роль, причина из фиксированного справочника и снимок контекста (что было до/после).</li>
        </ul>
      </Card>

      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? selected.action_label : ''}
        subtitle={selected ? `${formatDateTimeRu(selected.created_at)} · ${selected.actor_label}` : undefined}
      >
        {selected ? (
          <div className="space-y-3">
            <div className="rounded-lg border border-line px-3 py-1">
              <KeyValue label="ID события" value={selected.id} mono />
              <KeyValue label="Действие" value={`${selected.action} — ${selected.action_label}`} />
              <KeyValue label="Объект" value={`${selected.entity_type} · ${selected.entity_id ?? '—'}`} mono />
              <KeyValue label="Рекомендация" value={selected.recommendation_id ?? '—'} mono />
              <KeyValue label="Причина" value={selected.reason_label ?? selected.reason_code ?? '—'} />
              <KeyValue label="Комментарий" value={selected.reason ?? '—'} />
              <KeyValue label="Роль" value={`${selected.actor_label} (${selected.actor_role})`} />
            </div>
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Payload</p>
              <pre className={cn('max-h-72 overflow-auto thin-scroll rounded-lg bg-slate-900 p-2 text-[10px] text-slate-100')}>
                {JSON.stringify(selected.payload ?? {}, null, 2)}
              </pre>
            </div>
            {selected.context ? (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Контекст</p>
                <pre className="max-h-52 overflow-auto thin-scroll rounded-lg bg-slate-900 p-2 text-[10px] text-slate-100">
                  {JSON.stringify(selected.context, null, 2)}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
