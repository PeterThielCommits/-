'use client';

import { useEffect, useState } from 'react';
import { useApi } from '@/lib/useApi';
import { apiGet, apiPost, ApiClientError } from '@/lib/client';
import { useApp } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import { Badge, Button, EmptyState, ErrorState, SectionCard, Segmented, Skeleton, cn } from '@/components/ui';
import type { PatientAppointment, PatientOffer } from '@/core/patient';
import { formatDateTimeRu, formatTime } from '@/lib/time';

/**
 * Демонстрационный пациентский канал (вместо SMS/WhatsApp) + очередь запросов для сотрудника.
 * Принципы: молчание ≠ отмена; запрос ничего не меняет, пока сотрудник не подтвердил;
 * новое время назначается только с согласия пациента.
 */

interface PatientView {
  patient_ref: string;
  appointments: PatientAppointment[];
  offers: PatientOffer[];
  waitlist: Array<{ entry_id: string; specialty_name: string; status: string }>;
  rules: string[];
}
interface Samples { with_appointments: Array<{ patient_ref: string; next_at: string; upcoming: number }>; with_offers: string[] }
interface RequestItem {
  id: string; appointment_id: string; patient_ref: string; request_type: 'cancel' | 'reschedule'; status: string; note: string | null;
  created_at: string; outcome: { slot_freed?: string | null; recovery?: { recommendation_id: string | null; reason: string } | null } | null;
  appointment: { start_at: string; end_at: string; specialty_name: string; branch_name: string; doctor_name: string; status: string };
}

const REQ_TONE = { pending: 'warning', approved: 'success', declined: 'neutral' } as const;
const REQ_LABEL: Record<string, string> = { pending: 'Ждёт сотрудника', approved: 'Применён', declined: 'Отклонён' };

function PatientSide() {
  const { pushToast } = useApp();
  const [ref, setRef] = useState('');
  const [view, setView] = useState<PatientView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const samples = useApi<Samples>('/patient/samples');

  const open = async (code: string) => {
    const normalized = code.trim().toUpperCase();
    setBusy('open');
    setProblem(null);
    try {
      setView(await apiGet<PatientView>(`/patient/${normalized}`));
      setRef(normalized);
    } catch (error) {
      setView(null);
      setProblem(error instanceof ApiClientError ? error.message : 'Не удалось открыть канал');
    } finally {
      setBusy(null);
    }
  };
  const run = async (key: string, fn: () => Promise<{ message?: string }>) => {
    setBusy(key);
    try {
      const result = await fn();
      pushToast({ tone: 'success', title: result.message ?? 'Готово' });
      await open(ref);
    } catch (error) {
      pushToast({ tone: 'error', title: 'Не получилось', description: error instanceof ApiClientError ? error.message : undefined });
      await open(ref).catch(() => undefined);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <SectionCard title="Войти как пациент" subtitle="Используются только синтетические коды. Внутренний демо-канал заменяет SMS и WhatsApp.">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void open(ref); }}>
          <label className="text-xs font-medium text-ink-soft">Код пациента
            <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="PAT-00122" className="mt-1 block w-44 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200" />
          </label>
          <Button type="submit" variant="primary" loading={busy === 'open'}>Открыть</Button>
          {samples.data ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
              Примеры:
              {[...new Set([...samples.data.with_offers, ...samples.data.with_appointments.map((s) => s.patient_ref)])].slice(0, 6).map((code) => (
                <button key={code} type="button" onClick={() => void open(code)} className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink-soft hover:bg-slate-50">{code}</button>
              ))}
            </div>
          ) : null}
        </form>
        <p role="alert" className="mt-2 text-xs text-rose-700">{problem}</p>
      </SectionCard>

      {view ? (
        <>
          <ul className="grid gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-[11.5px] text-teal-900 sm:grid-cols-3">
            {view.rules.map((rule) => <li key={rule}>• {rule}</li>)}
          </ul>

          {view.offers.length > 0 ? (
            <SectionCard title="Вам предложено время" subtitle="Освободилось окно, подходящее под вашу заявку. Запись будет создана только после вашего согласия и подтверждения сотрудником.">
              <ul className="space-y-2">
                {view.offers.map((offer) => (
                  <li key={offer.recommendation_id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line p-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">{offer.specialty_name} · {formatDateTimeRu(offer.start_at)}–{formatTime(offer.end_at)}</p>
                      <p className="text-xs text-ink-muted">{offer.branch_name} · {offer.doctor_name}</p>
                    </div>
                    {offer.patient_consent === 'accepted' ? (
                      <Badge tone="success">Вы согласились · ждём сотрудника</Badge>
                    ) : (
                      <div className="flex gap-2">
                        <Button size="sm" variant="success" loading={busy === `a${offer.recommendation_id}`} onClick={() => run(`a${offer.recommendation_id}`, () => apiPost(`/patient/offers/${offer.recommendation_id}`, { patient_ref: view.patient_ref, answer: 'accept' }))}>Согласен</Button>
                        <Button size="sm" variant="secondary" loading={busy === `d${offer.recommendation_id}`} onClick={() => run(`d${offer.recommendation_id}`, () => apiPost(`/patient/offers/${offer.recommendation_id}`, { patient_ref: view.patient_ref, answer: 'decline' }))}>Отказаться</Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </SectionCard>
          ) : null}

          <SectionCard title="Ваши предстоящие визиты">
            {view.appointments.length === 0 ? (
              <EmptyState icon="📅" title="Предстоящих визитов нет" description="Когда появится запись, вы сможете подтвердить, отменить или перенести её здесь." />
            ) : (
              <ul className="space-y-2">
                {view.appointments.map((a) => (
                  <li key={a.appointment_id} className="rounded-lg border border-line p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-ink">{a.specialty_name} · {formatDateTimeRu(a.start_at)}</p>
                      <Badge tone={a.confirmation_status === 'confirmed' ? 'success' : 'neutral'}>{a.confirmation_status === 'confirmed' ? 'Подтверждён' : 'Не подтверждён'}</Badge>
                      {a.status !== 'scheduled' ? <Badge tone="neutral">{a.status === 'cancelled' ? 'Отменён' : a.status}</Badge> : null}
                      {a.pending_request ? <Badge tone="warning">{a.pending_request.type === 'cancel' ? 'Запрошена отмена' : 'Запрошен перенос'} · ждёт сотрудника</Badge> : null}
                    </div>
                    <p className="mt-0.5 text-xs text-ink-muted">{a.branch_name} · {a.doctor_name} · каб. {a.room_id} · {a.duration_minutes} мин</p>
                    {a.status === 'scheduled' && !a.pending_request ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {a.confirmation_status !== 'confirmed' ? (
                          <Button size="sm" variant="success" loading={busy === `c${a.appointment_id}`} onClick={() => run(`c${a.appointment_id}`, () => apiPost(`/patient/appointments/${a.appointment_id}/confirm`, { patient_ref: view.patient_ref }))}>Подтвердить визит</Button>
                        ) : null}
                        <Button size="sm" variant="secondary" loading={busy === `r${a.appointment_id}`} onClick={() => run(`r${a.appointment_id}`, () => apiPost(`/patient/appointments/${a.appointment_id}/request`, { patient_ref: view.patient_ref, type: 'reschedule' }))}>Запросить перенос</Button>
                        <Button size="sm" variant="secondary" loading={busy === `x${a.appointment_id}`} onClick={() => run(`x${a.appointment_id}`, () => apiPost(`/patient/appointments/${a.appointment_id}/request`, { patient_ref: view.patient_ref, type: 'cancel' }))}>Запросить отмену</Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          {view.waitlist.length > 0 ? (
            <SectionCard title="В листе ожидания">
              <ul className="space-y-1 text-xs text-ink-soft">
                {view.waitlist.map((w) => <li key={w.entry_id}>{w.specialty_name} · <span className="font-mono">{w.entry_id}</span> · {w.status === 'offered' ? 'вам предложено время' : 'ждём подходящее окно'}</li>)}
              </ul>
            </SectionCard>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function StaffQueue() {
  const { pushToast } = useApp();
  const { data, error, loading, refreshing, refresh } = useApi<{ items: RequestItem[] }>('/patient-requests');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => { const t = setInterval(refresh, 15000); return () => clearInterval(t); }, [refresh]);

  const decide = async (id: string, action: 'approve' | 'decline') => {
    setBusy(id + action);
    try {
      const result = await apiPost<{ message: string }>(`/patient-requests/${id}/decision`, { action });
      pushToast({ tone: 'success', title: action === 'approve' ? 'Запрос применён' : 'Запрос отклонён', description: result.message });
      refresh();
    } catch (caught) {
      pushToast({ tone: 'error', title: 'Не получилось', description: caught instanceof ApiClientError ? caught.message : undefined });
      refresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <SectionCard title="Запросы пациентов" subtitle="Подтверждённая отмена освобождает слот и сразу запускает поиск кандидата из листа ожидания. Итоговую запись всё равно подтверждает сотрудник." contentClassName={cn('p-0', refreshing && 'opacity-60 transition-opacity')}>
      {loading && !data ? <div className="p-5"><Skeleton className="h-32" /></div> : null}
      {error && !data ? <div className="p-5"><ErrorState message={error.message} code={error.code} onRetry={refresh} compact /></div> : null}
      {data && data.items.length === 0 ? <div className="p-5"><EmptyState icon="📨" title="Запросов нет" description="Когда пациент попросит отменить или перенести запись в пациентском канале, запрос появится здесь." /></div> : null}
      {data && data.items.length > 0 ? (
        <ul className="divide-y divide-line-soft">
          {data.items.map((req) => (
            <li key={req.id} className="px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={req.request_type === 'cancel' ? 'danger' : 'info'}>{req.request_type === 'cancel' ? 'Отмена' : 'Перенос'}</Badge>
                <span className="font-mono text-xs text-ink">{req.patient_ref}</span>
                <span className="text-xs text-ink-soft">{req.appointment.specialty_name} · {formatDateTimeRu(req.appointment.start_at)} · {req.appointment.branch_name}</span>
                <Badge tone={REQ_TONE[req.status as keyof typeof REQ_TONE] ?? 'neutral'} className="ml-auto">{REQ_LABEL[req.status] ?? req.status}</Badge>
              </div>
              {req.note ? <p className="mt-1 text-[11.5px] text-ink-muted">«{req.note}»</p> : null}
              {req.status === 'pending' ? (
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="primary" loading={busy === req.id + 'approve'} onClick={() => decide(req.id, 'approve')}>Подтвердить и освободить слот</Button>
                  <Button size="sm" variant="secondary" loading={busy === req.id + 'decline'} onClick={() => decide(req.id, 'decline')}>Отклонить</Button>
                </div>
              ) : req.outcome?.recovery ? (
                <p className="mt-1 text-[11.5px] text-ink-muted">{req.outcome.recovery.recommendation_id ? `Найден кандидат — предложение ${req.outcome.recovery.recommendation_id} на странице «Рекомендации».` : req.outcome.recovery.reason}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </SectionCard>
  );
}

export default function PatientPage() {
  const [tab, setTab] = useState<'patient' | 'staff'>('patient');
  return (
    <div>
      <PageHeader
        title="Подтверждения и возврат слотов"
        description="Пациентский канал и очередь запросов сотрудника. Молчание пациента не считается отменой; слот освобождается только после подтверждённой отмены, а не из-за высокого риска неявки."
        badge={<Badge tone="brand">Демо-канал · без SMS</Badge>}
        actions={<Segmented ariaLabel="Роль экрана" size="sm" value={tab} onChange={setTab} options={[{ value: 'patient', label: 'Пациент' }, { value: 'staff', label: 'Сотрудник' }]} />}
      />
      {tab === 'patient' ? <PatientSide /> : <StaffQueue />}
    </div>
  );
}
