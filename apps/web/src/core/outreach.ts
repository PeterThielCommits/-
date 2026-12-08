/**
 * Outreach (call-list) service — turns risk scores into concrete coordinator work.
 *
 * Unique to MEDFLOW: the risk model is not only displayed, it produces a prioritised action
 * list with an estimated effect ("confirm + remind" counterfactual), and every item is
 * tracked so the operations team can see completion.
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import type { Filters } from './filters';
import { appointmentToRiskInput, predictRisk, simulateAction } from './risk';
import { SPECIALTY_LABELS } from './config';
import { writeAuditEvent } from './audit';
import { clinicDay } from './sql';

export interface OutreachItem {
  appointment_id: string;
  patient_ref: string;
  branch_name: string;
  specialty_name: string;
  doctor_name: string;
  scheduled_start_at: string;
  duration_minutes: number;
  lead_time_days: number;
  confirmation_status: string;
  reminder_sent: boolean;
  probability: number;
  level: string;
  top_factor: string | null;
  suggested_action: string;
  expected_probability_after: number | null;
  expected_reduction_pp: number | null;
  task_status: string | null;
  task_id: string | null;
}

export async function getOutreachList(
  filters: Filters,
  options: { limit?: number; onlyUnconfirmed?: boolean } = {},
  ctxIn?: ClinicContext,
): Promise<{ items: OutreachItem[]; scanned: number; model_available: boolean }> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  if (!ctx.mlEnabled) return { items: [], scanned: 0, model_available: false };

  const rows = await db.query<Record<string, any>>(
    `SELECT a.*, b.name_ru AS branch_name, d.display_name_ru AS doctor_name
     FROM appointments a
     JOIN branches b ON b.branch_id = a.branch_id
     JOIN doctors d ON d.doctor_id = a.doctor_id
     WHERE a.status = 'scheduled'
       AND a.scheduled_start_at >= $1 AND a.scheduled_start_at < $2
       AND ($3::text IS NULL OR a.branch_id = $3)
       AND ($4::text IS NULL OR a.specialty = $4)
     ORDER BY a.scheduled_start_at ASC
     LIMIT 1500`,
    [
      new Date(ctx.demoNowMs).toISOString(),
      new Date(ctx.demoNowMs + 7 * 86_400_000).toISOString(),
      filters.branch,
      filters.specialty,
    ],
  );

  const tasks = await db.query<{ appointment_id: string; id: string; status: string }>(
    `SELECT id, appointment_id, status FROM outreach_tasks WHERE status <> 'skipped'`,
  );
  const taskMap = new Map(tasks.map((task) => [task.appointment_id, task]));

  const items: OutreachItem[] = [];
  for (const row of rows) {
    const risk = predictRisk(appointmentToRiskInput(row));
    if (!risk) continue;
    if (options.onlyUnconfirmed && String(row.confirmation_status) === 'confirmed') continue;
    const simulation = simulateAction(appointmentToRiskInput(row));
    const task = taskMap.get(String(row.appointment_id));
    items.push({
      appointment_id: String(row.appointment_id),
      patient_ref: String(row.patient_ref),
      branch_name: String(row.branch_name),
      specialty_name: SPECIALTY_LABELS[String(row.specialty)]?.ru ?? String(row.specialty),
      doctor_name: String(row.doctor_name),
      scheduled_start_at: new Date(row.scheduled_start_at).toISOString(),
      duration_minutes: Number(row.duration_minutes),
      lead_time_days: Number(row.lead_time_days),
      confirmation_status: String(row.confirmation_status),
      reminder_sent: Boolean(row.reminder_sent),
      probability: risk.probability,
      level: risk.level,
      top_factor: risk.factors[0] ? `${risk.factors[0].label}: ${risk.factors[0].detail}` : null,
      suggested_action:
        String(row.confirmation_status) !== 'confirmed'
          ? 'Позвонить и подтвердить время приёма'
          : Boolean(row.reminder_sent)
            ? 'Отправить повторное напоминание за 24 часа'
            : 'Отправить SMS-напоминание',
      expected_probability_after: simulation ? simulation.probability : null,
      expected_reduction_pp: simulation ? simulation.delta_pp : null,
      task_status: task ? String(task.status) : null,
      task_id: task ? String(task.id) : null,
    });
  }

  items.sort((a, b) => b.probability - a.probability);
  return {
    items: items.slice(0, options.limit ?? 25),
    scanned: rows.length,
    model_available: true,
  };
}

export async function createOutreachTasks(
  appointmentIds: string[],
  role: string,
  ctxIn?: ClinicContext,
): Promise<{ created: number; skipped: number; ids: string[] }> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  if (appointmentIds.length === 0) return { created: 0, skipped: 0, ids: [] };

  const placeholders = appointmentIds.map((_, index) => `$${index + 1}`).join(', ');
  const rows = await db.query<Record<string, any>>(
    `SELECT a.appointment_id, a.patient_ref, a.branch_id, a.confirmation_status, a.reminder_sent,
            a.scheduled_start_at, a.duration_minutes
     FROM appointments a
     WHERE a.appointment_id IN (${placeholders}) AND a.status = 'scheduled'`,
    appointmentIds,
  );

  const existing = await db.query<{ appointment_id: string }>(
    `SELECT appointment_id FROM outreach_tasks WHERE status = 'open'`,
  );
  const existingSet = new Set(existing.map((row) => row.appointment_id));

  const ids: string[] = [];
  let skipped = 0;
  for (const row of rows) {
    if (existingSet.has(String(row.appointment_id))) {
      skipped += 1;
      continue;
    }
    const id = `TSK-${Date.now().toString(36).toUpperCase()}-${ids.length + 1}`;
    const risk = ctx.mlEnabled ? predictRisk(appointmentToRiskInput(row)) : null;
    const priority = risk && risk.probability >= 0.4 ? 'high' : risk && risk.probability >= 0.2 ? 'medium' : 'low';
    const reason = risk
      ? `Риск неявки ${(risk.probability * 100).toFixed(0)}% · ${risk.factors[0]?.label ?? 'модель'}`
      : 'Задача создана вручную координатором';
    await db.query(
      `INSERT INTO outreach_tasks (id, appointment_id, patient_ref, branch_id, channel, priority, reason, status, created_at, created_by)
       VALUES ($1,$2,$3,$4,'call',$5,$6,'open',$7,$8)`,
      [id, row.appointment_id, row.patient_ref, row.branch_id, priority, reason, new Date().toISOString(), role],
    );
    ids.push(id);
  }

  if (ids.length > 0) {
    await writeAuditEvent({
      action: 'outreach',
      actorRole: role,
      entityType: 'outreach_batch',
      entityId: ids[0],
      reasonCode: 'call_list_created',
      reason: `Создано ${ids.length} задач на обзвон пациентов с повышенным риском неявки.`,
      payload: { appointment_ids: appointmentIds.slice(0, 50), created: ids.length, skipped },
    });
  }

  return { created: ids.length, skipped, ids };
}

export async function listOutreachTasks(
  ctxIn?: ClinicContext,
): Promise<Array<Record<string, unknown>>> {
  void (ctxIn ?? (await getClinicContext()));
  await ensureReady();
  const db = await getDb();
  const rows = await db.query<Record<string, any>>(
    `SELECT t.*, a.scheduled_start_at, b.name_ru AS branch_name
     FROM outreach_tasks t
     LEFT JOIN appointments a ON a.appointment_id = t.appointment_id
     LEFT JOIN branches b ON b.branch_id = t.branch_id
     ORDER BY t.created_at DESC LIMIT 100`,
  );
  return rows.map((row) => ({
    id: String(row.id),
    appointment_id: row.appointment_id,
    patient_ref: row.patient_ref,
    branch_name: row.branch_name,
    channel: row.channel,
    priority: row.priority,
    reason: row.reason,
    status: row.status,
    created_at: new Date(row.created_at).toISOString(),
    scheduled_start_at: row.scheduled_start_at ? new Date(row.scheduled_start_at).toISOString() : null,
  }));
}

export class OutreachTaskError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** Human marks a call outcome: done (reached / confirmed) or skipped (unreachable). Audited. */
export async function completeOutreachTask(
  input: {
    task_id: string;
    status: 'done' | 'skipped';
    /** Real call outcome. `confirmed` writes the confirmation back to the appointment. */
    outcome?: 'confirmed' | 'no_answer' | 'refused';
    note?: string;
  },
  role: string,
): Promise<{
  id: string;
  status: string;
  audit_event_id: string;
  appointment_confirmed: boolean;
}> {
  await ensureReady();
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const rows = await db.query<{ id: string; status: string; appointment_id: string | null }>(
    `UPDATE outreach_tasks SET status = $2, completed_at = $3
     WHERE id = $1 AND status = 'open'
     RETURNING id, status, appointment_id`,
    [input.task_id, input.status, nowIso],
  );
  if (rows.length === 0) {
    throw new OutreachTaskError('task_not_open', 'Задача не найдена или уже закрыта', 409);
  }
  let appointmentConfirmed = false;
  if (input.status === 'done' && input.outcome === 'confirmed' && rows[0].appointment_id) {
    await db.query(`UPDATE appointments SET confirmation_status = 'confirmed' WHERE appointment_id = $1`, [
      rows[0].appointment_id,
    ]);
    appointmentConfirmed = true;
  }
  const auditId = await writeAuditEvent({
    action: input.status === 'done' ? 'outreach_done' : 'outreach_skipped',
    actorRole: role,
    entityType: 'outreach',
    entityId: input.task_id,
    reasonCode: input.outcome ?? (input.status === 'done' ? 'call_completed' : 'unreachable'),
    reason: input.note ?? null,
    payload: { appointment_id: rows[0].appointment_id, appointment_confirmed: appointmentConfirmed },
  });
  return { id: rows[0].id, status: rows[0].status, audit_event_id: auditId, appointment_confirmed: appointmentConfirmed };
}

export async function rescoreAppointmentDay(
  day: string,
  ctxIn?: ClinicContext,
): Promise<{ day: string; appointments: number; high: number; medium: number }> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const rows = await db.query<Record<string, any>>(
    `SELECT * FROM appointments WHERE status = 'scheduled' AND ${clinicDay('scheduled_start_at')} = $1`,
    [day],
  );
  let high = 0;
  let medium = 0;
  let scanned = 0;
  for (const row of rows) {
    const risk = ctx.mlEnabled ? predictRisk(appointmentToRiskInput(row)) : null;
    if (!risk) break;
    scanned += 1;
    if (risk.level === 'high') high += 1;
    if (risk.level === 'medium') medium += 1;
  }
  return { day, appointments: scanned, high, medium };
}
