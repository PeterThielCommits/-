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

export async function generateRecommendations(
  options: { branch?: string | null; specialty?: string | null; limit?: number; role: DemoRole | string },
  ctxIn?: ClinicContext,
): Promise<{ created: number; expired: number; scanned: { slots: number; waitlist: number }; items: RecommendationItem[] }> {
  const ctx = ctxIn ?? (await getClinicContext());
  if (!ctx.mlEnabled) {
    // The recommendation engine is rule-based and works without ML; only risk context is
    // omitted. We still note it in the response through risk_context = null.
  }
  await ensureReady();
  const db = await getDb();
  const limit = Math.min(Math.max(options.limit ?? 12, 1), 40);

  const [slotRows, waitlistRows, index] = await Promise.all([
    loadHorizonSlots(db, ctx, { branch: options.branch ?? null, specialty: options.specialty ?? null }),
    loadWaitlist(db, { branch: options.branch ?? null, specialty: options.specialty ?? null }),
    loadConflicts(db, ctx),
  ]);

  const slots = slotRows.map(slotToLike);
  const entries: WaitlistLike[] = waitlistRows.map((row) => ({
    entry_id: row.entry_id,
    patient_ref: row.patient_ref,
    branch_id: row.branch_id,
    specialty: row.specialty,
    required_duration_minutes: Number(row.required_duration_minutes),
    created_ms: toMs(row.created_at),
    preferred_window: row.preferred_window,
    preferred_doctor_id: row.preferred_doctor_id,
    urgency: row.urgency,
  }));

  const assignments = assignRecommendations(entries, slots, index, ctx.demoNowMs, limit);
  if (assignments.length === 0) {
    return { created: 0, expired: 0, scanned: { slots: slots.length, waitlist: entries.length }, items: [] };
  }

  const slotById = new Map(slotRows.map((row) => [row.slot_id, row]));
  const branchNames = new Map(
    (await db.query<{ branch_id: string; name_ru: string }>(`SELECT branch_id, name_ru FROM branches`)).map((row) => [
      row.branch_id,
      row.name_ru,
    ]),
  );
  const doctorNames = new Map(
    (await db.query<{ doctor_id: string; display_name_ru: string }>(`SELECT doctor_id, display_name_ru FROM doctors`)).map(
      (row) => [row.doctor_id, row.display_name_ru],
    ),
  );
  const entryById = new Map(waitlistRows.map((row) => [row.entry_id, row]));

  const batchId = `BATCH-${Date.now().toString(36).toUpperCase()}`;
  const nowIso = new Date().toISOString();
  let created = 0;

  // Pending proposals from earlier batches become stale once a new batch is generated.
  const expired = await db.query<{ id: string }>(
    `UPDATE recommendations SET status = 'expired', decided_at = $1
     WHERE status = 'pending' RETURNING id`,
    [nowIso],
  );

  for (const assignment of assignments) {
    const slotRow = slotById.get(assignment.slot.slot_id);
    const entryRow = entryById.get(assignment.entry.entry_id);
    if (!slotRow || !entryRow) continue;

    const dayStart = dayStartMs(dayOf(slotRow.start_at));
    const utilizationBefore = await doctorDayUtilization(
      db,
      slotRow.doctor_id,
      new Date(dayStart).toISOString(),
      new Date(dayStart + 86_400_000).toISOString(),
    );
    const addedMinutes = Number(slotRow.duration_minutes);
    const utilizationAfter = {
      ...utilizationBefore,
      booked_minutes: utilizationBefore.booked_minutes + addedMinutes,
      utilization:
        utilizationBefore.available_minutes > 0
          ? (utilizationBefore.booked_minutes + addedMinutes) / utilizationBefore.available_minutes
          : null,
    };

    const rationale = describeRationale(assignment, {
      doctor: doctorNames.get(slotRow.doctor_id) ?? slotRow.doctor_id,
      branch: branchNames.get(slotRow.branch_id) ?? slotRow.branch_id,
      room: slotRow.room_id,
      specialty: SPECIALTY_LABELS[slotRow.specialty]?.ru ?? slotRow.specialty,
      slotLabel: `${formatDateRu(slotRow.start_at)} ${formatTime(slotRow.start_at)}–${formatTime(slotRow.end_at)}`,
    });

    // Risk context: how many high-risk appointments are already booked that day?
    let riskContext: Record<string, unknown> | null = null;
    if (ctx.mlEnabled) {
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
      utilization_after: round(utilizationAfter.utilization),
      delta_pp: round(
        (utilizationAfter.utilization ?? 0) > 0 && utilizationBefore.utilization !== null
          ? ((utilizationAfter.utilization ?? 0) - utilizationBefore.utilization) * 100
          : null,
      ),
      booked_minutes_before: utilizationBefore.booked_minutes,
      available_minutes: utilizationBefore.available_minutes,
      waiting_days: assignment.waiting_days,
      score_components: assignment.components,
    };

    const id = `REC-${nowIso.replace(/[-:TZ.]/g, '').slice(0, 14)}-${String(created + 1).padStart(2, '0')}`;

    await db.query(
      `INSERT INTO recommendations
        (id, slot_id, waitlist_entry_id, score, rank, constraints_checked, rationale,
         expected_effect, risk_context, status, model_version, batch_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb,$9::jsonb,'pending',$10,$11,$12)
       ON CONFLICT (id) DO NOTHING`,
      [
        id,
        slotRow.slot_id,
        entryRow.entry_id,
        assignment.score,
        created + 1,
        JSON.stringify(assignment.checks),
        rationale,
        JSON.stringify(expectedEffect),
        riskContext ? JSON.stringify(riskContext) : null,
        ctx.mlEnabled ? 'noshow-lr-v1.0.0' : null,
        batchId,
        nowIso,
      ],
    );
    await db.query(`UPDATE waitlist SET status = 'offered' WHERE entry_id = $1 AND status = 'active'`, [
      entryRow.entry_id,
    ]);
    created += 1;
  }

  await db.query(
    `INSERT INTO audit_events (id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
     VALUES ($1,'recommendation_batch',$2,$3,'generate','batch_generated',$4,$5::jsonb,$6)`,
    [
      `AUD-${Date.now().toString(36).toUpperCase()}`,
      batchId,
      String(options.role),
      `Сформировано ${created} предложений; просканировано ${slots.length} слотов и ${entries.length} заявок листа ожидания.`,
      JSON.stringify({ slots: slots.length, waitlist: entries.length, created, expired: expired.length }),
      nowIso,
    ],
  );

  const items = await listRecommendations({ status: 'pending', limit: 60 }, ctx);
  return { created, expired: expired.length, scanned: { slots: slots.length, waitlist: entries.length }, items };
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
    throw new DecisionError(
      'already_decided',
      `Рекомендация уже в статусе «${recommendation.status}» — повторное решение невозможно`,
      409,
      { status: recommendation.status, decided_at: recommendation.decided_at },
    );
  }
  if (!input.reason_code) {
    throw new DecisionError('reason_required', 'Укажите причину решения: без неё аудит неполный', 422);
  }

  // Domain timestamps follow the frozen demo clock (the platform's "now"), so a booking
  // created during the demo can never be time-stamped *after* its own visit — the database
  // CHECK constraint enforces the same invariant.
  const nowIso = ctx.demoNow;
  const auditId = `AUD-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 1000)}`;

  if (input.action === 'reject') {
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE recommendations SET status = 'rejected', decided_at = $2 WHERE id = $1 AND status = 'pending'`,
        [recommendationId, nowIso],
      );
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
          nowIso,
        ],
      );
    });
    return {
      status: 'rejected',
      appointment_id: null,
      audit_event_id: auditId,
      expected_effect: recommendation.expected_effect ?? {},
      message: 'Рекомендация отклонена, причина записана в журнал аудита. Слот остался свободным.',
    };
  }

  // ---------------------------------------------------------------- acceptance ----
  // Re-validate constraints at decision time using fresh data.
  const conflicts = await loadConflicts(db, ctx);
  const slotRow = await db.query<SlotRowDb>(
    `${SLOT_SELECT} WHERE s.slot_id = $1`,
    [recommendation.slot_id],
  );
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

  const appointmentId = `APT-REC-${Date.now().toString(36).toUpperCase()}`;
  const startIso = new Date(slot.start_ms).toISOString();
  const endIso = new Date(slot.end_ms).toISOString();

  const result = await db.transaction(async (tx) => {
    // Atomic reservation: only one caller can flip free → booked.
    const booked = await tx.query<{ slot_id: string }>(
      `UPDATE slots SET status = 'booked', appointment_id = $2
       WHERE slot_id = $1 AND status = 'free' RETURNING slot_id`,
      [recommendation.slot_id, appointmentId],
    );
    if (booked.length === 0) {
      throw new DecisionError(
        'slot_taken',
        'Слот уже занят другим действием. Обновите список рекомендаций.',
        409,
      );
    }

    // Recompute patient history snapshot at the moment of booking (pre-visit state only).
    const history = await tx.query<{ attended: number; no_shows: number; cancellations: number; visits: number }>(
      `SELECT
         count(*) FILTER (WHERE status = 'attended')::int AS attended,
         count(*) FILTER (WHERE status = 'no_show')::int AS no_shows,
         count(*) FILTER (WHERE status = 'cancelled')::int AS cancellations,
         count(*) FILTER (WHERE status = 'attended')::int AS visits
       FROM appointments WHERE patient_ref = $1`,
      [entry.patient_ref],
    );
    const stats = history[0] ?? { attended: 0, no_shows: 0, cancellations: 0, visits: 0 };
    const terminal = Number(stats.attended) + Number(stats.no_shows);
    const attendanceRate = terminal > 0 ? Number(stats.attended) / terminal : null;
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
        startIso,
        endIso,
        slot.duration_minutes,
        leadDays,
        Number(stats.no_shows),
        Number(stats.cancellations),
        Number(stats.visits),
        attendanceRate,
        Number(stats.visits) === 0,
        recommendation.slot_id,
      ],
    );

    await tx.query(`UPDATE waitlist SET status = 'fulfilled' WHERE entry_id = $1`, [
      recommendation.waitlist_entry_id,
    ]);
    await tx.query(
      `UPDATE recommendations
         SET status = 'accepted', decided_at = $2, appointment_id = $3
       WHERE id = $1 AND status = 'pending'`,
      [recommendationId, nowIso, appointmentId],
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
          constraints_checked: checks,
          session_context: {
            note: 'Действие подтверждено оператором; автоматических изменений расписания нет.',
          },
        }),
        nowIso,
      ],
    );

    return { appointmentId };
  });

  const dayStart = dayStartMs(dayOf(startIso));
  const utilizationBefore = await doctorDayUtilization(
    db,
    slot.doctor_id,
    new Date(dayStart).toISOString(),
    new Date(dayStart + 86_400_000).toISOString(),
  );
  const utilizationAfter = await doctorDayUtilization(
    db,
    slot.doctor_id,
    new Date(dayStart).toISOString(),
    new Date(dayStart + 86_400_000).toISOString(),
  );
  void utilizationBefore;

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
  const result = await db.query<{ id: string }>(
    `UPDATE recommendations r SET status = 'expired', decided_at = $1
     FROM slots s
     WHERE s.slot_id = r.slot_id AND r.status = 'pending'
       AND (s.status <> 'free' OR s.start_at < $2)
     RETURNING r.id`,
    [new Date().toISOString(), new Date(ctx.demoNowMs).toISOString()],
  );
  return result.length;
}
