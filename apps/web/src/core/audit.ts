/** Immutable audit journal: who decided what, when and why. */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import { invalidateCache } from '../lib/cache';
import { ROLE_LABELS, type DemoRole } from './config';

export interface AuditItem {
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
  context: {
    slot_id?: string;
    patient_ref?: string;
    doctor_name?: string;
    branch_name?: string;
    slot_start_at?: string;
    expected_effect?: Record<string, unknown>;
  } | null;
}

const ACTION_LABELS: Record<string, string> = {
  accept: 'Подтверждение рекомендации',
  reject: 'Отклонение рекомендации',
  generate: 'Генерация предложений',
  seed: 'Перегенерация демо-данных',
  outreach: 'Задача на обзвон',
  outreach_done: 'Звонок выполнен',
  outreach_skipped: 'Звонок не удался',
  ml_toggle: 'Переключение доступности ML',
  model_toggle: 'Переключение доступности ML',
};

const REASON_LABELS: Record<string, string> = {
  confirmed: 'пациент подтвердил приём',
  confirmed_by_phone: 'пациент подтвердил по телефону',
  matches_preference: 'совпадает с предпочтением',
  clinically_urgent: 'срочность по направлению',
  no_answer: 'не дозвонились',
  refused: 'пациент отказался',
  unreachable: 'не удалось связаться',
  patient_refused: 'пациент отказался от времени',
  doctor_unavailable: 'врач недоступен',
  prefers_other_branch: 'нужен другой филиал',
  duplicate_booking: 'уже есть активная запись',
  patient_conflict: 'конфликт с другой записью',
  batch_generated: 'сформировано пачкой',
  call_completed: 'звонок выполнен',
  other: 'другая причина',
};

export async function listAudit(
  params: { limit?: number; action?: string | null; role?: string | null },
  ctxIn?: ClinicContext,
): Promise<{ items: AuditItem[]; stats: Record<string, number>; total: number }> {
  const ctx = ctxIn ?? (await getClinicContext());
  void ctx;
  await ensureReady();
  const db = await getDb();
  const limit = Math.min(params.limit ?? 100, 300);

  const rows = await db.query<Record<string, any>>(
    `SELECT e.*, r.expected_effect, s.start_at AS slot_start_at, s.doctor_id,
            d.display_name_ru AS doctor_name, b.name_ru AS branch_name,
            r.waitlist_entry_id
     FROM audit_events e
     LEFT JOIN recommendations r ON r.id = e.recommendation_id
     LEFT JOIN slots s ON s.slot_id = r.slot_id
     LEFT JOIN doctors d ON d.doctor_id = s.doctor_id
     LEFT JOIN branches b ON b.branch_id = s.branch_id
     WHERE ($1::text IS NULL OR e.action = $1)
       AND ($2::text IS NULL OR e.actor_role = $2)
     ORDER BY e.created_at DESC
     LIMIT $3`,
    [params.action && params.action !== 'all' ? params.action : null, params.role && params.role !== 'all' ? params.role : null, limit],
  );

  const statsRows = await db.query<Record<string, unknown>>(
    `SELECT action, count(*)::int AS count FROM audit_events GROUP BY 1`,
  );
  const stats: Record<string, number> = {};
  for (const row of statsRows) stats[String(row.action)] = Number(row.count);

  const items: AuditItem[] = rows.map((row) => {
    const payload = (row.payload as Record<string, unknown> | null) ?? null;
    const role = String(row.actor_role) as DemoRole;
    return {
      id: String(row.id),
      created_at: new Date(row.created_at).toISOString(),
      actor_role: String(row.actor_role),
      actor_label: ROLE_LABELS[role]?.ru ?? String(row.actor_role),
      action: String(row.action),
      action_label: ACTION_LABELS[String(row.action)] ?? String(row.action),
      reason_label: row.reason_code ? REASON_LABELS[String(row.reason_code)] ?? null : null,
      reason_code: row.reason_code ?? null,
      reason: row.reason ?? null,
      entity_type: String(row.entity_type),
      entity_id: row.entity_id ? String(row.entity_id) : null,
      recommendation_id: row.recommendation_id ? String(row.recommendation_id) : null,
      payload,
      context:
        row.slot_start_at || row.doctor_name
          ? {
              slot_id: row.slot_id ? String(payload?.slot_id ?? '') : undefined,
              patient_ref: payload?.patient_ref ? String(payload.patient_ref) : undefined,
              doctor_name: row.doctor_name ? String(row.doctor_name) : undefined,
              branch_name: row.branch_name ? String(row.branch_name) : undefined,
              slot_start_at: row.slot_start_at ? new Date(row.slot_start_at).toISOString() : undefined,
              expected_effect: (row.expected_effect as Record<string, unknown>) ?? undefined,
            }
          : null,
    };
  });

  return { items, stats, total: Object.values(stats).reduce((sum, value) => sum + value, 0) };
}

export async function writeAuditEvent(params: {
  action: string;
  actorRole: string;
  entityType?: string;
  entityId?: string;
  reasonCode?: string | null;
  reason?: string | null;
  payload?: Record<string, unknown> | null;
  recommendationId?: string | null;
}): Promise<string> {
  await ensureReady();
  const db = await getDb();
  const id = `AUD-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 10_000)}`;
  await db.query(
    `INSERT INTO audit_events (id, recommendation_id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
    [
      id,
      params.recommendationId ?? null,
      params.entityType ?? 'system',
      params.entityId ?? null,
      params.actorRole,
      params.action,
      params.reasonCode ?? null,
      params.reason ?? null,
      params.payload ? JSON.stringify(params.payload) : null,
      new Date().toISOString(),
    ],
  );
  // Любая запись в журнал = состоявшаяся мутация: производные агрегаты (проверки целостности)
  // больше не актуальны.
  invalidateCache();
  return id;
}
