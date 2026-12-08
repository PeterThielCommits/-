'use client';

import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApi } from '@/lib/useApi';
import { apiPost, ApiClientError } from '@/lib/client';
import { useApp } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import { FiltersBar } from '@/components/filters-bar';
import { Badge, Button, EmptyState, ErrorState, InfoHint, MetricCard, SectionCard, Segmented, Skeleton, cn } from '@/components/ui';
import type { UnmetItem, UnmetGapRow } from '@/core/unmet';
import { dayMonthRu, formatDateTimeRu, formatMinutes } from '@/lib/time';

/**
 * Неудовлетворённый спрос: обращения, для которых не нашлось подходящего времени.
 * Только зарегистрированные обращения — это нижняя граница спроса, а не рынок целиком.
 */

interface UnmetData {
  items: UnmetItem[];
  summary: {
    total: number; open: number; converted: number; withdrawn: number; demand_minutes: number;
    median_waiting_days: number | null; max_waiting_days: number | null; accepts_alternative_share: number | null;
    capacity_gap: number; process_gap: number; alternative_exists: number;
  };
  gap: UnmetGapRow[];
  by_reason: Array<{ code: string; label: string; count: number }>;
  reasons: Array<{ code: string; label: string }>;
  disclaimer: string;
}

const VERDICT = {
  process_gap: { tone: 'warning', label: 'Окно есть — записать сразу' },
  alternative_exists: { tone: 'info', label: 'Есть альтернатива' },
  capacity_gap: { tone: 'danger', label: 'Дефицит мощности' },
} as const;
const PERIOD_LABEL: Record<string, string> = { morning: 'утро', afternoon: 'день', any: 'любое время' };
const STATUS_TONE: Record<string, 'brand' | 'success' | 'neutral'> = { open: 'brand', converted: 'success', withdrawn: 'neutral' };
const STATUS_LABEL: Record<string, string> = { open: 'Открыто', converted: 'В листе ожидания', withdrawn: 'Отозвано' };

const inputCls = 'w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200';

function RegisterForm({ data, onDone }: { data: UnmetData; onDone: () => void }) {
  const { meta, filters, pushToast } = useApp();
  const today = meta?.platform.anchor_date ?? '';
  const [form, setForm] = useState({
    patient_ref: '', specialty: filters.specialty || 'therapy', branch_id: filters.branch || '',
    preferred_period: 'any', preferred_from: today, preferred_to: today, required_duration_minutes: 30,
    reason_code: 'no_free_slot', accepts_alternative: true,
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: string, value: unknown) => setForm((prev) => ({ ...prev, [key]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const created = await apiPost<UnmetItem>('/unmet-demand', {
        ...form,
        patient_ref: form.patient_ref.trim().toUpperCase(),
        branch_id: form.branch_id || null,
        required_duration_minutes: Number(form.required_duration_minutes),
      });
      pushToast({ tone: 'success', title: 'Обращение зарегистрировано', description: created.feasibility.explanation });
      set('patient_ref', '');
      onDone();
    } catch (error) {
      const message = error instanceof ApiClientError ? error.message : 'Не удалось сохранить обращение';
      setProblem(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" noValidate>
      <label className="text-xs font-medium text-ink-soft">Код пациента (синтетический)
        <input className={cn(inputCls, 'mt-1 font-mono')} placeholder="PAT-00458" value={form.patient_ref} onChange={(e) => set('patient_ref', e.target.value)} required pattern="PAT-\d{5}" aria-describedby="demand-form-error" />
      </label>
      <label className="text-xs font-medium text-ink-soft">Специальность
        <select className={cn(inputCls, 'mt-1')} value={form.specialty} onChange={(e) => set('specialty', e.target.value)}>
          {meta?.specialties.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </select>
      </label>
      <label className="text-xs font-medium text-ink-soft">Допустимый филиал
        <select className={cn(inputCls, 'mt-1')} value={form.branch_id} onChange={(e) => set('branch_id', e.target.value)}>
          <option value="">Любой филиал</option>
          {meta?.branches.map((b) => <option key={b.branch_id} value={b.branch_id}>{b.name}</option>)}
        </select>
      </label>
      <label className="text-xs font-medium text-ink-soft">Длительность, мин
        <input type="number" min={10} max={120} step={5} className={cn(inputCls, 'mt-1')} value={form.required_duration_minutes} onChange={(e) => set('required_duration_minutes', e.target.value)} />
      </label>
      <label className="text-xs font-medium text-ink-soft">Период с
        <input type="date" className={cn(inputCls, 'mt-1')} value={form.preferred_from} onChange={(e) => set('preferred_from', e.target.value)} required />
      </label>
      <label className="text-xs font-medium text-ink-soft">Период по
        <input type="date" className={cn(inputCls, 'mt-1')} value={form.preferred_to} min={form.preferred_from} onChange={(e) => set('preferred_to', e.target.value)} required />
      </label>
      <label className="text-xs font-medium text-ink-soft">Время суток
        <select className={cn(inputCls, 'mt-1')} value={form.preferred_period} onChange={(e) => set('preferred_period', e.target.value)}>
          <option value="any">Любое</option><option value="morning">Утро</option><option value="afternoon">День</option>
        </select>
      </label>
      <label className="text-xs font-medium text-ink-soft">Причина отсутствия записи
        <select className={cn(inputCls, 'mt-1')} value={form.reason_code} onChange={(e) => set('reason_code', e.target.value)}>
          {data.reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-xs font-medium text-ink-soft sm:col-span-2">
        <input type="checkbox" className="h-4 w-4 rounded border-line text-brand-700" checked={form.accepts_alternative} onChange={(e) => set('accepts_alternative', e.target.checked)} />
        Пациент готов принять альтернативное окно
      </label>
      <div className="flex items-center gap-3 sm:col-span-2 lg:justify-end">
        <p id="demand-form-error" role="alert" className="text-xs text-rose-700">{problem}</p>
        <Button type="submit" variant="primary" loading={busy}>Зарегистрировать</Button>
      </div>
    </form>
  );
}

export default function DemandPage() {
  const { filters, pushToast } = useApp();
  const [status, setStatus] = useState<'open' | 'converted' | 'withdrawn' | 'all'>('open');
  const { data, error, loading, refreshing, refresh } = useApi<UnmetData>(
    '/unmet-demand',
    { branch: filters.branch || undefined, specialty: filters.specialty || undefined, status },
    [filters.branch, filters.specialty, status],
  );
  const [busyId, setBusyId] = useState<string | null>(null);

  const act = async (id: string, kind: 'convert' | 'withdraw') => {
    setBusyId(id);
    try {
      await apiPost(`/unmet-demand/${id}/${kind}`);
      pushToast({ tone: 'success', title: kind === 'convert' ? 'Добавлено в лист ожидания' : 'Обращение отозвано', description: 'Действие записано в журнал аудита.' });
      refresh();
    } catch (caught) {
      pushToast({ tone: 'error', title: 'Действие не выполнено', description: caught instanceof ApiClientError ? caught.message : undefined });
    } finally {
      setBusyId(null);
    }
  };

  const chart = (data?.gap ?? []).map((row) => ({ name: row.specialty_name, demand: row.demand_minutes, free: row.free_minutes }));

  return (
    <div>
      <PageHeader
        title="Неудовлетворённый спрос"
        description="Обращения, которым не нашлось подходящего времени, и сравнение с реально свободной мощностью в одних единицах — минутах. Система различает дефицит мощности и разрыв процесса записи."
        badge={<Badge tone="brand">Зарегистрированные обращения</Badge>}
      />
      <FiltersBar showPeriod={false} />

      <div className="space-y-4">
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12px] leading-relaxed text-amber-900" role="note">
          <b>Важно:</b> {data?.disclaimer ?? 'Показаны только зарегистрированные обращения: это нижняя граница спроса, а не полный рыночный спрос.'}
        </p>

        {loading && !data ? <Skeleton className="h-64" /> : null}
        {error && !data ? <ErrorState message={error.message} code={error.code} onRetry={refresh} /> : null}

        {data ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <MetricCard label="Открытых обращений" value={data.summary.open} tone="brand" hint={`Всего зарегистрировано: ${data.summary.total}`} />
              <MetricCard label="Требуемое время" value={formatMinutes(data.summary.demand_minutes)} tone="neutral" hint="Сумма длительностей открытых обращений" />
              <MetricCard label="Дефицит мощности" value={data.summary.capacity_gap} unit="обращ." tone={data.summary.capacity_gap > 0 ? 'bad' : 'good'} hint="Нет свободных окон нужной длительности на 7 дней" />
              <MetricCard label="Разрыв процесса" value={data.summary.process_gap} unit="обращ." tone={data.summary.process_gap > 0 ? 'warn' : 'good'} hint="Подходящее окно есть — пациента можно записать сразу" />
              <MetricCard label="Ожидание, медиана" value={data.summary.median_waiting_days ?? '—'} unit="дн." tone="neutral" hint={`Максимум: ${data.summary.max_waiting_days ?? '—'} дн.; готовы на альтернативу: ${data.summary.accepts_alternative_share === null ? '—' : `${Math.round(data.summary.accepts_alternative_share * 100)}%`}`} />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <SectionCard title="Спрос и свободная мощность по специальностям" subtitle="Минуты открытых обращений против свободных слотов на 7 дней вперёд" action={<InfoHint text="Единица — минуты. Зарегистрированный спрос сопоставляется только со свободными опубликованными слотами той же специальности." />}>
                {chart.length === 0 ? (
                  <EmptyState icon="📭" title="Нет открытых обращений" description="В выбранном срезе нет зарегистрированного неудовлетворённого спроса." />
                ) : (
                  <div className="h-64 w-full" role="img" aria-label="Столбчатая диаграмма: минуты спроса и свободные минуты по специальностям">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#64748b' }} interval={0} />
                        <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                        <Tooltip formatter={(value: number, name: string) => [`${value} мин`, name === 'demand' ? 'Спрос (обращения)' : 'Свободная мощность']} />
                        <Legend formatter={(value: string) => (value === 'demand' ? 'Спрос (обращения)' : 'Свободная мощность')} wrapperStyle={{ fontSize: 11 }} />
                        <Bar dataKey="demand" fill="#be123c" radius={[3, 3, 0, 0]} />
                        <Bar dataKey="free" fill="#0f766e" radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </SectionCard>
              <SectionCard title="Почему записать не удалось" subtitle="Причины, названные при регистрации обращения">
                {data.by_reason.length === 0 ? (
                  <EmptyState icon="📭" title="Нет данных" description="Открытых обращений нет." />
                ) : (
                  <ul className="space-y-2.5">
                    {data.by_reason.map((row) => (
                      <li key={row.code}>
                        <div className="flex justify-between text-xs"><span className="text-ink-soft">{row.label}</span><span className="font-semibold tabular text-ink">{row.count}</span></div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-600" style={{ width: `${(row.count / Math.max(1, data.summary.open)) * 100}%` }} /></div>
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>
            </div>

            <SectionCard title="Зарегистрировать обращение" subtitle="Дубликат (тот же пациент, специальность и филиал, пока обращение открыто) будет отклонён. Система сразу проверит, есть ли подходящее окно.">
              <RegisterForm data={data} onDone={refresh} />
            </SectionCard>

            <SectionCard
              title="Обращения"
              subtitle="Для каждого — проверка по свободным слотам на 7 дней"
              action={<Segmented ariaLabel="Статус" size="sm" value={status} onChange={setStatus} options={[{ value: 'open', label: 'Открытые' }, { value: 'converted', label: 'В очереди' }, { value: 'withdrawn', label: 'Отозванные' }, { value: 'all', label: 'Все' }]} />}
              contentClassName={cn('p-0', refreshing && 'opacity-60 transition-opacity')}
            >
              {data.items.length === 0 ? (
                <div className="p-5"><EmptyState icon="📭" title="Обращений нет" description="Измените фильтры или статус." /></div>
              ) : (
                <ul className="divide-y divide-line-soft">
                  {data.items.slice(0, 40).map((item) => {
                    const verdict = VERDICT[item.feasibility.verdict];
                    return (
                      <li key={item.id} className="px-4 py-3 sm:px-5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] text-ink-faint">{item.id}</span>
                          <span className="font-mono text-xs text-ink">{item.patient_ref}</span>
                          <span className="text-xs font-semibold text-ink">{item.specialty_name}</span>
                          <Badge tone={STATUS_TONE[item.status] ?? 'neutral'}>{STATUS_LABEL[item.status] ?? item.status}</Badge>
                          {item.status === 'open' ? <Badge tone={verdict.tone}>{verdict.label}</Badge> : null}
                          <span className="ml-auto text-[11px] text-ink-muted">ждёт {item.waiting_days} дн.</span>
                        </div>
                        <p className="mt-1 text-[11.5px] text-ink-muted">
                          {item.required_duration_minutes} мин · {dayMonthRu(item.preferred_from)}–{dayMonthRu(item.preferred_to)} · {PERIOD_LABEL[item.preferred_period]} · {item.branch_id ?? 'любой филиал'} · {item.reason_label} · {item.accepts_alternative ? 'готов на альтернативу' : 'только запрошенное время'}
                        </p>
                        {item.status === 'open' ? (
                          <>
                            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-soft">{item.feasibility.explanation}</p>
                            {item.feasibility.examples.length > 0 ? (
                              <p className="mt-0.5 text-[11px] text-ink-faint">Ближайшие окна: {item.feasibility.examples.map((e) => formatDateTimeRu(e.start_at)).join(' · ')}</p>
                            ) : null}
                            <div className="mt-2 flex gap-2">
                              <Button size="sm" variant="primary" disabled={!item.branch_id} loading={busyId === item.id} onClick={() => act(item.id, 'convert')} title={item.branch_id ? undefined : 'Уточните филиал у пациента'}>В лист ожидания</Button>
                              <Button size="sm" variant="secondary" disabled={busyId === item.id} onClick={() => act(item.id, 'withdraw')}>Отозвано пациентом</Button>
                            </div>
                          </>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </SectionCard>
          </>
        ) : null}
      </div>
    </div>
  );
}
