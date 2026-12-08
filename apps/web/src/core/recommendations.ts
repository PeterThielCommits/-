/**
 * Recommendations service: generation, listing and human-in-the-loop decisions.
 *
 * Invariants enforced here (and covered by tests):
 *   • generation never mutates the schedule — it only proposes;
 *   • acceptance is atomic: the slot is booked with a conditional UPDATE (`status='free'`),
 *     so two coordinators can never double-book the same slot;
 *   • every decision writes an immutable audit event with actor role and reason;
 *   • constraints are re-validated at decision time, not only at generation time.
 */

import { getClinicContext, type ClinicContext } from './context';
import { ensureReady, getDb, type DbClient } from '../lib/db';
import { addDays, dayStartMs, formatDateRu, formatTime } from '../lib/time';
import {
  assignRecommendations,
  buildConflictIndex,
  describeRationale,
  evaluateCandidate,
  waitingDaysOf,
  type ScoredAssignment,
  type SlotLike,
  type WaitlistLike,
} from './optimizer';
import { SPECIALTY_LABELS, type DemoRole } from './config';
import { appointmentToRiskInput, predictRisk } from './risk';
import { auditNow, newId } from '../lib/ids';
import { invalidateCache } from '../lib/cache';

export interface RecommendationEffect {
  delta_pp: number;
  slot_minutes: number;
  waiting_days: number;
  score_components: Record<string, number>;
  available_minutes: number;
  utilization_after: number;
  utilization_before: number;
  booked_minutes_before: number;
  utilization_after_actual?: number;
}

export interface RecommendationRiskContext {
  day: string;
  scanned: number;
  high_risk_appointments: number;
}

export interface RecommendationItem {
  id: string;
  status: string;
  score: number;
  created_at: string;
  decided_at: string | null;
  appointment_id: string | null;
  model_version: string | null;
  /** Patient answer in the patient channel: null = no answer yet (silence is never consent). */
  patient_consent: 'accepted' | 'declined' | null;
  patient_consent_at: string | null;
  rationale: string;
  constraints_checked: Array<{ code: string; label: string; passed: boolean; detail: string }>;
  expected_effect: RecommendationEffect;
  risk_context: RecommendationRiskContext | null;
  slot: {
    slot_id: string;
    start_at: string;
    end_at: string;
    duration_minutes: number;
    branch_id: string;
    branch_name: string;
    specialty: string;
    specialty_name: string;
    doctor_id: string;
    doctor_name: string;
    room_id: string;
  };
  candidate: {
    entry_id: string;
    patient_ref: string;
    waiting_days: number;
    preferred_window: string;
    urgency: string;
    required_duration_minutes: number;
    created_at: string;
    source: string;
  };
}

interface SlotRowDb {
  slot_id: string;
  branch_id: string;
  doctor_id: string;
  room_id: string;
  specialty: string;
  start_at: Date | string;
  end_at: Date | string;
  duration_minutes: number;
  status: string;
  shift_start_at: Date | string;
  shift_end_at: Date | string;
  shift_status: string;
}

function toMs(value: Date | string | number): number {
  return value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(String(value));
}

function slotToLike(row: SlotRowDb): SlotLike {
  return {
    slot_id: row.slot_id,
    branch_id: row.branch_id,
    doctor_id: row.doctor_id,
    room_id: row.room_id,
    specialty: row.specialty,
    start_ms: toMs(row.start_at),
    end_ms: toMs(row.end_at),
    duration_minutes: Number(row.duration_minutes),
    status: row.status,
    shift_start_ms: toMs(row.shift_start_at),
    shift_end_ms: toMs(row.shift_end_at),
    shift_status: row.shift_status,
  };
}

const SLOT_SELECT = `
  SELECT s.*, sh.starts_at AS shift_start_at, sh.ends_at AS shift_end_at,
         sh.availability_status AS shift_status
  FROM slots s
  JOIN shifts sh ON sh.shift_id = s.shift_id`;

async function loadHorizonSlots(
  db: DbClient,
  ctx: ClinicContext,
  opts: { branch?: string | null; specialty?: string | null; statuses?: string[] } = {},
): Promise<SlotRowDb[]> {
  const statuses = opts.statuses ?? ['free'];
  const placeholders = statuses.map((_, index) => `$${index + 4}`).join(', ');
  return db.query<SlotRowDb>(
    `${SLOT_SELECT}
     WHERE s.start_at >= $1 AND s.start_at < $2
       AND s.status IN (${placeholders})
       AND ($3::text IS NULL OR s.branch_id = $3)
       AND ($${statuses.length + 4}::text IS NULL OR s.specialty = $${statuses.length + 4})`,
    [
      new Date(ctx.demoNowMs).toISOString(),
      new Date(dayStartMs(addDays(ctx.anchorDate, 7))).toISOString(),
      opts.branch ?? null,
      ...statuses,
      opts.specialty ?? null,
    ],
  );
}

async function loadWaitlist(db: DbClient, opts: { branch?: string | null; specialty?: string | null } = {}) {
  return db.query<{
    entry_id: string;
    patient_ref: string;
    branch_id: string;
    specialty: string;
    required_duration_minutes: number;
    created_at: Date | string;
    preferred_window: string;
    preferred_doctor_id: string | null;
    urgency: string;
    source: string;
  }>(
    `SELECT * FROM waitlist
     WHERE status = 'active'
       AND ($1::text IS NULL OR branch_id = $1)
       AND ($2::text IS NULL OR specialty = $2)
     ORDER BY created_at ASC`,
    [opts.branch ?? null, opts.specialty ?? null],
  );
}

async function loadConflicts(db: DbClient, ctx: ClinicContext) {
  const rows = await db.query<{
    doctor_id: string;
    room_id: string;
    patient_ref: string;
    start_at: Date | string;
    end_at: Date | string;
  }>(
    `SELECT doctor_id, room_id, patient_ref, scheduled_start_at AS start_at, scheduled_end_at AS end_at
     FROM appointments
     WHERE status IN ('scheduled', 'attended')
       AND scheduled_start_at >= $1 AND scheduled_start_at < $2`,
    [
      new Date(ctx.demoNowMs - 86_400_000).toISOString(),
      new Date(dayStartMs(addDays(ctx.anchorDate, 8))).toISOString(),
    ],
  );
  return buildConflictIndex(
    rows.map((row) => ({
      doctor_id: row.doctor_id,
      room_id: row.room_id,
      patient_ref: row.patient_ref,
      start_ms: toMs(row.start_at),
      end_ms: toMs(row.end_at),
    })),
  );
}

async function doctorDayUtilization(db: DbClient, doctorId: string, dayStartIso: string, dayEndIso: string) {
  const rows = await db.query<{ available: number; booked: number }>(
    `SELECT
       (SELECT COALESCE(sum(capacity_minutes), 0)::int FROM shifts
         WHERE doctor_id = $1 AND starts_at >= $2 AND starts_at < $3) AS available,
       (SELECT COALESCE(sum(duration_minutes), 0)::int FROM appointments
         WHERE doctor_id = $1 AND status IN ('scheduled','attended','no_show')
           AND scheduled_start_at >= $2 AND scheduled_start_at < $3) AS booked`,
    [doctorId, dayStartIso, dayEndIso],
  );
  const available = Number(rows[0]?.available ?? 0);
  const booked = Number(rows[0]?.booked ?? 0);
  return { available_minutes: available, booked_minutes: booked, utilization: available > 0 ? booked / available : null };
}

/**
 * Releases waitlist entries held by pending proposals that are about to expire.
 * Without this an entry stays `offered` forever and silently drops out of every later
 * batch — the patient would never be matched again.
 */
async function expirePending(db: DbClient, whereSql: string, params: unknown[]): Promise<string[]> {
  const expired = await db.query<{ id: string; waitlist_entry_id: string }>(
    `UPDATE recommendations r SET status = 'expired', decided_at = $1
     ${whereSql}
     RETURNING r.id, r.waitlist_entry_id`,
    params,
  );
  if (expired.length > 0) {
    const entryIds = [...new Set(expired.map((row) => row.waitlist_entry_id))];
    await db.query(
      `UPDATE waitlist SET status = 'active'
       WHERE status = 'offered' AND entry_id = ANY($1::text[])
         AND NOT EXISTS (
           SELECT 1 FROM recommendations r2
           WHERE r2.waitlist_entry_id = waitlist.entry_id AND r2.status = 'pending'
         )`,
      [entryIds],
    );
  }
  return expired.map((row) => row.id);
}

interface InsertContext {
  ctx: ClinicContext;
  batchId: string;
  nowIso: string;
  branchNames: Map<string, string>;
  doctorNames: Map<string, string>;
}

/** Persists one proposal (pending) and reserves its waitlist entry as `offered`. */
async function insertProposal(
  db: DbClient,
  assignment: ScoredAssignment,
  slotRow: SlotRowDb,
  rank: number,
  ic: InsertContext,
): Promise<string> {
  const dayStart = dayStartMs(dayOf(slotRow.start_at));
  const utilizationBefore = await doctorDayUtilization(
    db,
    slotRow.doctor_id,
    new Date(dayStart).toISOString(),
    new Date(dayStart + 86_400_000).toISOString(),
  );
  const addedMinutes = Number(slotRow.duration_minutes);
  const afterValue =
    utilizationBefore.available_minutes > 0
      ? (utilizationBefore.booked_minutes + addedMinutes) / utilizationBefore.available_minutes
      : null;

  const rationale = describeRationale(assignment, {
    doctor: ic.doctorNames.get(slotRow.doctor_id) ?? slotRow.doctor_id,
    branch: ic.branchNames.get(slotRow.branch_id) ?? slotRow.branch_id,
    room: slotRow.room_id,
    specialty: SPECIALTY_LABELS[slotRow.specialty]?.ru ?? slotRow.specialty,
    slotLabel: `${formatDateRu(slotRow.start_at)} ${formatTime(slotRow.start_at)}–${formatTime(slotRow.end_at)}`,
  });

  // Risk context is informational only: it never changes eligibility or ranking.
  let riskContext: Record<string, unknown> | null = null;
  if (ic.ctx.mlEnabled) {
    const sameDay = await db.query<Record<string, unknown>>(
      `SELECT * FROM appointments
       WHERE status = 'scheduled' AND branch_id = $1 AND scheduled_start_at >= $2 AND scheduled_start_at < $3
       LIMIT 400`,
      [slotRow.branch_id, new Date(dayStart).toISOString(), new Date(dayStart + 86_400_000).toISOString()],
    );
    let high = 0;
    let scanned = 0;
    for (const row of sameDay) {
      const prediction = predictRisk(appointmentToRiskInput(row));
      if (!prediction) break;
      scanned += 1;
      if (prediction.level === 'high') high += 1;
    }
    riskContext = { day: dayOf(slotRow.start_at), high_risk_appointments: high, scanned };
  }

  const expectedEffect = {
    slot_minutes: addedMinutes,
    utilization_before: round(utilizationBefore.utilization),
    utilization_after: round(afterValue),
    delta_pp:
      afterValue !== null && utilizationBefore.utilization !== null
        ? round((afterValue - utilizationBefore.utilization) * 100)
        : null,
    booked_minutes_before: utilizationBefore.booked_minutes,
    available_minutes: utilizationBefore.available_minutes,
    waiting_days: assignment.waiting_days,
    score_components: assignment.components,
  };

  const id = `REC-${ic.batchId.replace(/^BATCH-/, '')}-${String(rank).padStart(2, '0')}`;
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO recommendations
      (id, slot_id, waitlist_entry_id, score, rank, constraints_checked, rationale,
       expected_effect, risk_context, status, model_version, batch_id, created_at)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb,$9::jsonb,'pending',$10,$11,$12)
     RETURNING id`,
    [
      id,
      slotRow.slot_id,
      assignment.entry.entry_id,
      assignment.score,
      rank,
      JSON.stringify(assignment.checks),
      rationale,
      JSON.stringify(expectedEffect),
      riskContext ? JSON.stringify(riskContext) : null,
      ic.ctx.mlEnabled ? 'noshow-lr-v1.0.0' : null,
      ic.batchId,
      ic.nowIso,
    ],
  );
  await db.query(`UPDATE waitlist SET status = 'offered' WHERE entry_id = $1 AND status = 'active'`, [
    assignment.entry.entry_id,
  ]);
  return inserted[0].id;
}

async function loadNames(db: DbClient) {
  const [branches, doctors] = await Promise.all([
    db.query<{ branch_id: string; name_ru: string }>(`SELECT branch_id, name_ru FROM branches`),
    db.query<{ doctor_id: string; display_name_ru: string }>(`SELECT doctor_id, display_name_ru FROM doctors`),
  ]);
  return {
    branchNames: new Map(branches.map((row) => [row.branch_id, row.name_ru])),
    doctorNames: new Map(doctors.map((row) => [row.doctor_id, row.display_name_ru])),
  };
}

function toWaitlistLike(row: Awaited<ReturnType<typeof loadWaitlist>>[number]): WaitlistLike {
  return {
    entry_id: row.entry_id,
    patient_ref: row.patient_ref,
    branch_id: row.branch_id,
    specialty: row.specialty,
    required_duration_minutes: Number(row.required_duration_minutes),
    created_ms: toMs(row.created_at),
    preferred_window: row.preferred_window,
    preferred_doctor_id: row.preferred_doctor_id,
    urgency: row.urgency,
  };
}

export async function generateRecommendations(
  options: { branch?: string | null; specialty?: string | null; limit?: number; role: DemoRole | string },
  ctxIn?: ClinicContext,
): Promise<{ created: number; expired: number; scanned: { slots: number; waitlist: number }; items: RecommendationItem[] }> {
  const ctx = ctxIn ?? (await getClinicContext());
  // The engine is rule-based and works without ML; only the informational risk context
  // is omitted (risk_context = null) when the model is switched off.
  await ensureReady();
  const db = await getDb();
  const limit = Math.min(Math.max(options.limit ?? 12, 1), 40);
  const batchId = newId('BATCH');
  const nowIso = new Date().toISOString();

  // One transaction: expiring the previous batch, re-reading the waitlist (now including
  // entries released by that expiry), inserting proposals and the audit event either all
  // happen or none of them do.
  const outcome = await db.transaction(async (tx) => {
    const expiredIds = await expirePending(tx, `WHERE r.status = 'pending'`, [nowIso]);

    const [slotRows, waitlistRows, index] = await Promise.all([
      loadHorizonSlots(tx, ctx, { branch: options.branch ?? null, specialty: options.specialty ?? null }),
      loadWaitlist(tx, { branch: options.branch ?? null, specialty: options.specialty ?? null }),
      loadConflicts(tx, ctx),
    ]);
    const slots = slotRows.map(slotToLike);
    const entries = waitlistRows.map(toWaitlistLike);
    const assignments = assignRecommendations(entries, slots, index, ctx.demoNowMs, limit);

    const slotById = new Map(slotRows.map((row) => [row.slot_id, row]));
    const names = await loadNames(tx);
    let created = 0;
    for (const assignment of assignments) {
      const slotRow = slotById.get(assignment.slot.slot_id);
      if (!slotRow) continue;
      await insertProposal(tx, assignment, slotRow, created + 1, { ctx, batchId, nowIso, ...names });
      created += 1;
    }

    await tx.query(
      `INSERT INTO audit_events (id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
       VALUES ($1,'recommendation_batch',$2,$3,'generate','batch_generated',$4,$5::jsonb,$6)`,
      [
        newId('AUD'),
        batchId,
        String(options.role),
        `Сформировано ${created} предложений; просканировано ${slots.length} слотов и ${entries.length} заявок листа ожидания.`,
        JSON.stringify({ slots: slots.length, waitlist: entries.length, created, expired: expiredIds.length }),
        auditNow(),
      ],
    );
    return { created, expired: expiredIds.length, scanned: { slots: slots.length, waitlist: entries.length } };
  });

  invalidateCache();
  const items = await listRecommendations({ status: 'pending', limit: 60 }, ctx);
  return { ...outcome, items };
}

/**
 * Slot recovery: after a *confirmed* cancellation the freed slot gets its own targeted
 * search over the active waitlist. Unlike a full batch it never expires other pending
 * proposals. Returns the created proposal id, or null when no compatible request exists.
 */
export async function proposeForSlot(
  db: DbClient,
  slotId: string,
  ctx: ClinicContext,
  role: string,
  /** The patient who released the slot (a reschedule) is never offered the same time back. */
  excludePatientRef?: string,
): Promise<{ recommendation_id: string | null; scanned: number; reason: string }> {
  const slotRows = await db.query<SlotRowDb>(`${SLOT_SELECT} WHERE s.slot_id = $1 AND s.status = 'free'`, [slotId]);
  if (slotRows.length === 0) {
    return { recommendation_id: null, scanned: 0, reason: 'Слот недоступен для подбора (не свободен).' };
  }
  const slotRow = slotRows[0];
  const [allWaitlist, index] = await Promise.all([
    loadWaitlist(db, { branch: slotRow.branch_id, specialty: slotRow.specialty }),
    loadConflicts(db, ctx),
  ]);
  const waitlistRows = excludePatientRef ? allWaitlist.filter((row) => row.patient_ref !== excludePatientRef) : allWaitlist;
  const assignments = assignRecommendations(waitlistRows.map(toWaitlistLike), [slotToLike(slotRow)], index, ctx.demoNowMs, 1);
  if (assignments.length === 0) {
    return {
      recommendation_id: null,
      scanned: waitlistRows.length,
      reason:
        waitlistRows.length === 0
          ? 'В листе ожидания нет активных заявок этой специальности и филиала.'
          : 'Ни одна активная заявка не прошла жёсткие ограничения (длительность, конфликты, время).',
    };
  }
  const batchId = newId('BATCH');
  const nowIso = new Date().toISOString();
  const names = await loadNames(db);
  const id = await insertProposal(db, assignments[0], slotRow, 1, { ctx, batchId, nowIso, ...names });
  await db.query(
    `INSERT INTO audit_events (id, recommendation_id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
     VALUES ($1,$2,'recommendation',$2,$3,'slot_recovery','slot_released',$4,$5::jsonb,$6)`,
    [
      newId('AUD'),
      id,
      role,
      `Освободившийся слот ${slotId} предложен заявке ${assignments[0].entry.entry_id}. Ожидает решения сотрудника.`,
      JSON.stringify({ slot_id: slotId, entry_id: assignments[0].entry.entry_id, scanned: waitlistRows.length }),
      auditNow(),
    ],
  );
  return { recommendation_id: id, scanned: waitlistRows.length, reason: 'Найден совместимый кандидат из листа ожидания.' };
}

function dayOf(value: Date | string): string {
  const ms = toMs(value);
  const shifted = new Date(ms + 5 * 3_600_000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(
    shifted.getUTCDate(),
  ).padStart(2, '0')}`;
}

function round(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.round(value * 10_000) / 10_000;
}

export async function listRecommendations(
  options: { status?: string; limit?: number } = {},
  ctxIn?: ClinicContext,
): Promise<RecommendationItem[]> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const status = options.status && options.status !== 'all' ? options.status : null;
  const limit = Math.min(options.limit ?? 40, 100);

  const rows = await db.query<Record<string, any>>(
    `SELECT r.*, s.start_at, s.end_at, s.duration_minutes, s.branch_id, s.specialty,
            s.doctor_id, s.room_id, s.status AS slot_status,
            w.patient_ref, w.created_at AS entry_created_at, w.preferred_window, w.urgency,
            w.required_duration_minutes, w.source,
            b.name_ru AS branch_name, d.display_name_ru AS doctor_name
     FROM recommendations r
     JOIN slots s ON s.slot_id = r.slot_id
     JOIN waitlist w ON w.entry_id = r.waitlist_entry_id
     JOIN branches b ON b.branch_id = s.branch_id
     JOIN doctors d ON d.doctor_id = s.doctor_id
     WHERE ($1::text IS NULL OR r.status = $1::text)
     ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.score DESC, r.created_at DESC
     LIMIT $2`,
    [status, limit],
  );

  return rows.map((row) => ({
    id: String(row.id),
    status: String(row.status),
    score: Number(row.score),
    created_at: new Date(row.created_at).toISOString(),
    decided_at: row.decided_at ? new Date(row.decided_at).toISOString() : null,
    appointment_id: row.appointment_id ? String(row.appointment_id) : null,
    model_version: row.model_version ?? null,
    patient_consent: (row.patient_consent ?? null) as RecommendationItem['patient_consent'],
    patient_consent_at: row.patient_consent_at ? new Date(row.patient_consent_at).toISOString() : null,
    rationale: String(row.rationale),
    constraints_checked: row.constraints_checked ?? [],
    expected_effect: (row.expected_effect ?? {}) as RecommendationEffect,
    risk_context: (row.risk_context ?? null) as RecommendationRiskContext | null,
    slot: {
      slot_id: String(row.slot_id),
      start_at: new Date(row.start_at).toISOString(),
      end_at: new Date(row.end_at).toISOString(),
      duration_minutes: Number(row.duration_minutes),
      branch_id: String(row.branch_id),
      branch_name: String(row.branch_name),
      specialty: String(row.specialty),
      specialty_name: SPECIALTY_LABELS[String(row.specialty)]?.ru ?? String(row.specialty),
      doctor_id: String(row.doctor_id),
      doctor_name: String(row.doctor_name),
      room_id: String(row.room_id),
    },
    candidate: {
      entry_id: String(row.waitlist_entry_id),
      patient_ref: String(row.patient_ref),
      waiting_days: Math.max(0, Math.floor((ctx.demoNowMs - toMs(row.entry_created_at)) / 86_400_000)),
      preferred_window: String(row.preferred_window),
      urgency: String(row.urgency),
      required_duration_minutes: Number(row.required_duration_minutes),
      created_at: new Date(row.entry_created_at).toISOString(),
      source: String(row.source),
    },
  }));
}

export interface RecommendationStats {
  counts: { pending: number; accepted: number; rejected: number; expired: number; total: number };
  accepted_effect: { appointments: number; added_minutes: number; avg_delta_pp: number; avg_waiting_days: number };
}

/** Aggregate counters for the recommendations screen (single scan, no per-row queries). */
export async function getRecommendationStats(ctxIn?: ClinicContext): Promise<RecommendationStats> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(
    `SELECT
       count(*) FILTER (WHERE status = 'pending')::int  AS pending,
       count(*) FILTER (WHERE status = 'accepted')::int AS accepted,
       count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
       count(*) FILTER (WHERE status = 'expired')::int  AS expired,
       count(*)::int AS total,
       COALESCE(sum(CASE WHEN status = 'accepted' THEN (expected_effect->>'slot_minutes')::numeric END), 0)::float AS added_minutes,
       COALESCE(avg(CASE WHEN status = 'accepted' THEN (expected_effect->>'delta_pp')::numeric END), 0)::float AS avg_delta_pp,
       COALESCE(avg(CASE WHEN status = 'accepted' THEN (expected_effect->>'waiting_days')::numeric END), 0)::float AS avg_waiting_days
     FROM recommendations`,
  );
  const row = rows[0] ?? {};
  const num = (value: unknown) => Number(value ?? 0);
  return {
    counts: {
      pending: num(row.pending),
      accepted: num(row.accepted),
      rejected: num(row.rejected),
      expired: num(row.expired),
      total: num(row.total),
    },
    accepted_effect: {
      appointments: num(row.accepted),
      added_minutes: Math.round(num(row.added_minutes)),
      avg_delta_pp: Number(num(row.avg_delta_pp).toFixed(2)),
      avg_waiting_days: Number(num(row.avg_waiting_days).toFixed(1)),
    },
  };
}

export interface DecisionInput {
  action: 'accept' | 'reject';
  reason_code: string;
  reason?: string;
  role: DemoRole | string;
}

export interface DecisionResult {
  status: 'accepted' | 'rejected';
  appointment_id: string | null;
  audit_event_id: string;
  expected_effect: Record<string, unknown>;
  message: string;
}

export class DecisionError extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** Accept reasons that themselves document the patient's consent (captured by staff). */
const CONSENT_BEARING_REASONS = new Set(['confirmed_by_phone']);

function alreadyDecided(status: string, decidedAt: unknown): DecisionError {
  return new DecisionError(
    'already_decided',
    `Рекомендация уже в статусе «${status}» — повторное решение невозможно`,
    409,
    { status, decided_at: decidedAt ?? null },
  );
}

export async function decideRecommendation(
  recommendationId: string,
  input: DecisionInput,
  ctxIn?: ClinicContext,
): Promise<DecisionResult> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();

  const rows = await db.query<Record<string, any>>(
    `SELECT r.*, s.start_at, s.end_at, s.duration_minutes, s.status AS slot_status,
            s.branch_id, s.specialty, s.doctor_id, s.room_id,
            w.patient_ref, w.required_duration_minutes, w.status AS waitlist_status
     FROM recommendations r
     JOIN slots s ON s.slot_id = r.slot_id
     JOIN waitlist w ON w.entry_id = r.waitlist_entry_id
     WHERE r.id = $1`,
    [recommendationId],
  );
  const recommendation = rows[0];
  if (!recommendation) {
    throw new DecisionError('not_found', 'Рекомендация не найдена', 404);
  }
  if (recommendation.status !== 'pending') {
    throw alreadyDecided(recommendation.status, recommendation.decided_at);
  }
  if (!input.reason_code) {
    throw new DecisionError('reason_required', 'Укажите причину решения: без неё аудит неполный', 422);
  }

  // Domain timestamps follow the frozen demo clock (the platform's "now"), so a booking
  // created during the demo can never be time-stamped *after* its own visit — the database
  // CHECK constraint enforces the same invariant.
  const nowIso = ctx.demoNow;
  const auditId = newId('AUD');

  if (input.action === 'reject') {
    await db.transaction(async (tx) => {
      // Claim the row first: a concurrent second decision gets 0 rows and a clean 409.
      const claimed = await tx.query<{ id: string }>(
        `UPDATE recommendations SET status = 'rejected', decided_at = $2
         WHERE id = $1 AND status = 'pending' RETURNING id`,
        [recommendationId, nowIso],
      );
      if (claimed.length === 0) throw alreadyDecided('decided', null);
      await tx.query(`UPDATE waitlist SET status = 'active' WHERE entry_id = $1 AND status = 'offered'`, [
        recommendation.waitlist_entry_id,
      ]);
      await tx.query(
        `INSERT INTO audit_events (id, recommendation_id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
         VALUES ($1,$2,'recommendation',$2,$3,'reject',$4,$5,$6::jsonb,$7)`,
        [
          auditId,
          recommendationId,
          String(input.role),
          input.reason_code,
          input.reason ?? '',
          JSON.stringify({ slot_id: recommendation.slot_id, entry_id: recommendation.waitlist_entry_id }),
          auditNow(),
        ],
      );
    });
    invalidateCache();
    return {
      status: 'rejected',
      appointment_id: null,
      audit_event_id: auditId,
      expected_effect: recommendation.expected_effect ?? {},
      message: 'Рекомендация отклонена, причина записана в журнал аудита. Слот остался свободным.',
    };
  }

  // ---------------------------------------------------------------- acceptance ----
  // Patient consent is mandatory for a schedule change: either the patient accepted the
  // offer in the patient channel, or staff record that consent was obtained by phone.
  const consent = recommendation.patient_consent as string | null;
  if (consent === 'declined') {
    throw new DecisionError('patient_declined', 'Пациент отказался от этого предложения — подтверждение невозможно.', 409);
  }
  if (consent !== 'accepted' && !CONSENT_BEARING_REASONS.has(input.reason_code)) {
    throw new DecisionError(
      'consent_required',
      'Нет согласия пациента: дождитесь ответа в пациентском канале или выберите причину «Пациент подтвердил время по телефону».',
      409,
    );
  }

  const appointmentId = newId('APT-REC');

  const result = await db.transaction(async (tx) => {
    // Claim the recommendation: exactly one decision can win.
    const claimed = await tx.query<{ id: string }>(
      `UPDATE recommendations
         SET status = 'accepted', decided_at = $2, appointment_id = $3
       WHERE id = $1 AND status = 'pending' RETURNING id`,
      [recommendationId, nowIso, appointmentId],
    );
    if (claimed.length === 0) throw alreadyDecided('decided', null);

    // Re-validate every hard constraint on fresh data *inside* the transaction.
    const conflicts = await loadConflicts(tx, ctx);
    const slotRow = await tx.query<SlotRowDb>(`${SLOT_SELECT} WHERE s.slot_id = $1`, [recommendation.slot_id]);
    if (slotRow.length === 0) {
      throw new DecisionError('slot_missing', 'Слот больше не существует', 409);
    }
    const slot = slotToLike(slotRow[0]);
    const entry: WaitlistLike = {
      entry_id: String(recommendation.waitlist_entry_id),
      patient_ref: String(recommendation.patient_ref),
      branch_id: String(recommendation.branch_id),
      specialty: String(recommendation.specialty),
      required_duration_minutes: Number(recommendation.required_duration_minutes),
      created_ms: ctx.demoNowMs,
      preferred_window: 'any',
      preferred_doctor_id: null,
      urgency: 'low',
    };
    const { checks, eligible } = evaluateCandidate(slot, entry, conflicts, ctx.demoNowMs);
    if (!eligible) {
      const failed = checks.filter((check) => !check.passed);
      throw new DecisionError(
        'constraints_failed',
        `Подтверждение отклонено: слот перестал удовлетворять ограничениям (${failed
          .map((check) => check.label)
          .join(', ')}). Сформируйте рекомендации заново.`,
        409,
        { checks },
      );
    }

    // Atomic reservation: only one caller can flip free → booked.
    const booked = await tx.query<{ slot_id: string }>(
      `UPDATE slots SET status = 'booked', appointment_id = $2
       WHERE slot_id = $1 AND status = 'free' RETURNING slot_id`,
      [recommendation.slot_id, appointmentId],
    );
    if (booked.length === 0) {
      throw new DecisionError('slot_taken', 'Слот уже занят другим действием. Обновите список рекомендаций.', 409);
    }

    // Patient history snapshot at the moment of booking (pre-visit state only).
    const history = await tx.query<{ attended: number; no_shows: number; cancellations: number }>(
      `SELECT
         count(*) FILTER (WHERE status = 'attended')::int AS attended,
         count(*) FILTER (WHERE status = 'no_show')::int AS no_shows,
         count(*) FILTER (WHERE status = 'cancelled')::int AS cancellations
       FROM appointments WHERE patient_ref = $1 AND scheduled_start_at < $2`,
      [entry.patient_ref, ctx.demoNow],
    );
    const stats = history[0] ?? { attended: 0, no_shows: 0, cancellations: 0 };
    const attended = Number(stats.attended);
    const terminal = attended + Number(stats.no_shows);
    const attendanceRate = terminal > 0 ? attended / terminal : null;
    const leadDays = Math.max(0, Math.floor((slot.start_ms - ctx.demoNowMs) / 86_400_000));

    await tx.query(
      `INSERT INTO appointments
        (appointment_id, branch_id, doctor_id, room_id, specialty, patient_ref, booking_created_at,
         scheduled_start_at, scheduled_end_at, duration_minutes, status, booking_channel, appointment_type,
         lead_time_days, previous_no_shows, previous_cancellations, previous_visits,
         historical_attendance_rate, reminder_sent, confirmation_status, is_new_patient, slot_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'scheduled','call','follow_up',$11,$12,$13,$14,$15,true,'confirmed',$16,$17,'recommendation')`,
      [
        appointmentId,
        slot.branch_id,
        slot.doctor_id,
        slot.room_id,
        slot.specialty,
        entry.patient_ref,
        nowIso,
        new Date(slot.start_ms).toISOString(),
        new Date(slot.end_ms).toISOString(),
        slot.duration_minutes,
        leadDays,
        Number(stats.no_shows),
        Number(stats.cancellations),
        attended,
        attendanceRate,
        attended === 0,
        recommendation.slot_id,
      ],
    );

    await tx.query(`UPDATE waitlist SET status = 'fulfilled' WHERE entry_id = $1`, [recommendation.waitlist_entry_id]);
    // A request registered as unmet demand is resolved by this booking.
    await tx.query(
      `UPDATE unmet_demand SET status = 'converted', resolved_at = $2
       WHERE waitlist_entry_id = $1 AND status IN ('open','converted') AND resolved_at IS NULL`,
      [recommendation.waitlist_entry_id, nowIso],
    );
    await tx.query(
      `INSERT INTO audit_events
        (id, recommendation_id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
       VALUES ($1,$2,'recommendation',$2,$3,'accept',$4,$5,$6::jsonb,$7)`,
      [
        auditId,
        recommendationId,
        String(input.role),
        input.reason_code,
        input.reason ?? '',
        JSON.stringify({
          slot_id: recommendation.slot_id,
          entry_id: recommendation.waitlist_entry_id,
          patient_ref: entry.patient_ref,
          appointment_id: appointmentId,
          patient_consent: consent ?? 'by_phone',
          constraints_checked: checks,
          session_context: {
            note: 'Действие подтверждено оператором; автоматических изменений расписания нет.',
          },
        }),
        auditNow(),
      ],
    );
    return { appointmentId, slot };
  });
  invalidateCache();

  const dayStart = dayStartMs(dayOf(new Date(result.slot.start_ms).toISOString()));
  const utilizationAfter = await doctorDayUtilization(
    db,
    result.slot.doctor_id,
    new Date(dayStart).toISOString(),
    new Date(dayStart + 86_400_000).toISOString(),
  );

  return {
    status: 'accepted',
    appointment_id: result.appointmentId,
    audit_event_id: auditId,
    expected_effect: {
      ...(recommendation.expected_effect ?? {}),
      utilization_after_actual: round(utilizationAfter.utilization),
      slot_minutes: Number(recommendation.duration_minutes),
    },
    message: `Слот забронирован, запись ${result.appointmentId} создана. Изменение зафиксировано в журнале аудита.`,
  };
}

export async function waitlistOverview(ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const rows = await db.query<Record<string, any>>(
    `SELECT entry_id, patient_ref, branch_id, specialty, required_duration_minutes, created_at,
            preferred_window, urgency, status, source
     FROM waitlist ORDER BY created_at ASC`,
  );
  return rows.map((row) => ({
    entry_id: String(row.entry_id),
    patient_ref: String(row.patient_ref),
    branch_id: String(row.branch_id),
    specialty: String(row.specialty),
    required_duration_minutes: Number(row.required_duration_minutes),
    created_at: new Date(row.created_at).toISOString(),
    waiting_days: waitingDaysOf(
      {
        entry_id: String(row.entry_id),
        patient_ref: '',
        branch_id: '',
        specialty: '',
        required_duration_minutes: 0,
        created_ms: toMs(row.created_at),
        preferred_window: '',
        preferred_doctor_id: null,
        urgency: '',
      },
      ctx.demoNowMs,
    ),
    preferred_window: String(row.preferred_window),
    urgency: String(row.urgency),
    status: String(row.status),
    source: String(row.source),
  }));
}

export async function expireStaleRecommendations(ctxIn?: ClinicContext): Promise<number> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const expired = await db.transaction((tx) =>
    expirePending(
      tx,
      `FROM slots s
       WHERE s.slot_id = r.slot_id AND r.status = 'pending'
         AND (s.status <> 'free' OR s.start_at < $2)`,
      [new Date().toISOString(), new Date(ctx.demoNowMs).toISOString()],
    ),
  );
  if (expired.length > 0) invalidateCache();
  return expired.length;
}
