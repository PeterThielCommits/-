/**
 * Unmet Demand Intelligence.
 *
 * Registers contacts for which no suitable time was found, de-duplicates them, checks
 * whether capacity actually exists (a request with a free compatible slot is a *process*
 * gap, not a capacity gap), converts requests into waitlist entries and compares the
 * registered demand with free capacity in the same unit (minutes).
 *
 * Honesty rule: these are *registered* requests only. Patients who gave up without calling
 * are invisible here, so this is a lower bound of demand — never "total market demand".
 */

import { ensureReady, getDb, type DbClient } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import { SPECIALTY_LABELS } from './config';
import { addDays, dayStartMs } from '../lib/time';
import { windowOf } from './optimizer';
import { auditNow, newId } from '../lib/ids';
import { invalidateCache } from '../lib/cache';
import { mulberry32 } from '../data/generator';

export const UNMET_REASONS = [
  { code: 'no_free_slot', label: 'Нет свободных слотов в нужный период' },
  { code: 'no_matching_window', label: 'Есть слоты, но не в удобное время' },
  { code: 'duration_too_long', label: 'Нет окна нужной длительности' },
  { code: 'branch_unavailable', label: 'Нужный филиал недоступен' },
  { code: 'doctor_unavailable', label: 'Нужный врач недоступен' },
  { code: 'other', label: 'Другая причина' },
] as const;

export type UnmetReason = (typeof UNMET_REASONS)[number]['code'];

export interface UnmetInput {
  patient_ref: string;
  specialty: string;
  branch_id: string | null;
  preferred_period: 'morning' | 'afternoon' | 'any';
  preferred_from: string;
  preferred_to: string;
  required_duration_minutes: number;
  reason_code: UnmetReason;
  accepts_alternative: boolean;
  channel?: string;
}

export interface FeasibilitySlot {
  slot_id: string;
  start_at: string;
  branch_id: string;
  doctor_id: string;
  duration_minutes: number;
}

export interface Feasibility {
  /** Free slots that satisfy specialty, branch, duration, period and time-of-day. */
  exact: number;
  /** Free slots that satisfy specialty & duration anywhere in the 7-day horizon. */
  alternative: number;
  examples: FeasibilitySlot[];
  verdict: 'capacity_gap' | 'process_gap' | 'alternative_exists';
  explanation: string;
}

export class UnmetError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public details?: unknown,
  ) {
    super(message);
  }
}

const reasonLabel = (code: string) => UNMET_REASONS.find((item) => item.code === code)?.label ?? code;

export function dedupeKey(input: Pick<UnmetInput, 'patient_ref' | 'specialty' | 'branch_id'>): string {
  return `${input.patient_ref}|${input.specialty}|${input.branch_id ?? 'any'}`;
}

/* ------------------------------------------------------------------ seed ---------- */

/**
 * Deterministic synthetic seed (seed = 42) for the demo. Re-applied after every dataset
 * reseed: the marker stores the `seeded_at` it was generated for.
 */
async function ensureUnmetSeed(db: DbClient, ctx: ClinicContext): Promise<void> {
  const marker = await db.query<{ value: string }>(`SELECT value FROM system_meta WHERE key = 'unmet_seeded_for'`);
  if (marker[0]?.value === ctx.seededAt) return;

  const [patients, specialties, branches] = await Promise.all([
    db.query<{ patient_ref: string }>(`SELECT patient_ref FROM patients ORDER BY patient_ref LIMIT 600`),
    db.query<{ specialty: string; default_duration_minutes: number }>(`SELECT specialty, default_duration_minutes FROM specialties ORDER BY specialty`),
    db.query<{ branch_id: string }>(`SELECT branch_id FROM branches ORDER BY branch_id`),
  ]);
  if (patients.length === 0 || specialties.length === 0 || branches.length === 0) return;

  // Demand pressure is skewed towards specialties that are hardest to book (high fill rate
  // in the horizon) — derived from the data, not hand-picked.
  const pressure = await db.query<{ specialty: string; fill: number }>(
    `SELECT specialty,
            (count(*) FILTER (WHERE status = 'booked'))::float / NULLIF(count(*), 0) AS fill
     FROM slots WHERE start_at >= $1 AND start_at < $2 GROUP BY specialty`,
    [new Date(ctx.demoNowMs).toISOString(), new Date(dayStartMs(addDays(ctx.anchorDate, 8))).toISOString()],
  );
  const fillBy = new Map(pressure.map((row) => [row.specialty, Number(row.fill ?? 0.5)]));
  const weights = specialties.map((row) => 0.3 + (fillBy.get(row.specialty) ?? 0.5) ** 3 * 3);
  const totalWeight = weights.reduce((sum, value) => sum + value, 0);

  const rng = mulberry32(42_0420);
  const pickWeighted = () => {
    let roll = rng() * totalWeight;
    for (let index = 0; index < specialties.length; index += 1) {
      roll -= weights[index];
      if (roll <= 0) return specialties[index];
    }
    return specialties[specialties.length - 1];
  };
  const reasons: UnmetReason[] = ['no_free_slot', 'no_free_slot', 'no_free_slot', 'no_matching_window', 'no_matching_window', 'duration_too_long', 'branch_unavailable', 'doctor_unavailable'];
  const periods = ['morning', 'afternoon', 'any'] as const;

  await db.transaction(async (tx) => {
    await tx.query(`DELETE FROM unmet_demand WHERE created_by = 'synthetic'`);
    const used = new Set<string>();
    let created = 0;
    for (let attempt = 0; attempt < 200 && created < 42; attempt += 1) {
      const patient = patients[Math.floor(rng() * patients.length)].patient_ref;
      const spec = pickWeighted();
      const branch = rng() < 0.2 ? null : branches[Math.floor(rng() * branches.length)].branch_id;
      const key = dedupeKey({ patient_ref: patient, specialty: spec.specialty, branch_id: branch });
      if (used.has(key)) continue;
      used.add(key);
      const daysAgo = Math.floor(rng() * 21);
      const createdMs = ctx.demoNowMs - daysAgo * 86_400_000 - Math.floor(rng() * 8) * 3_600_000;
      const fromOffset = Math.floor(rng() * 4);
      const from = addDays(ctx.anchorDate, fromOffset - Math.min(daysAgo, 3));
      const to = addDays(from, 2 + Math.floor(rng() * 6));
      const roll = rng();
      const status = roll < 0.78 ? 'open' : roll < 0.9 ? 'converted' : 'withdrawn';
      const duration = spec.default_duration_minutes + (rng() < 0.2 ? 15 : 0);
      await tx.query(
        `INSERT INTO unmet_demand
          (id, dedupe_key, patient_ref, specialty, branch_id, preferred_period, preferred_from, preferred_to,
           required_duration_minutes, reason_code, accepts_alternative, channel, status, created_at, resolved_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'synthetic')`,
        [
          `UNM-${String(created + 1).padStart(4, '0')}`,
          key,
          patient,
          spec.specialty,
          branch,
          periods[Math.floor(rng() * periods.length)],
          from,
          to,
          duration,
          reasons[Math.floor(rng() * reasons.length)],
          rng() < 0.55,
          rng() < 0.6 ? 'call' : rng() < 0.5 ? 'web' : 'reception',
          status,
          new Date(createdMs).toISOString(),
          status === 'open' ? null : new Date(createdMs + 86_400_000).toISOString(),
        ],
      );
      created += 1;
    }
    await tx.query(
      `INSERT INTO system_meta (key, value, updated_at) VALUES ('unmet_seeded_for', $1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
      [ctx.seededAt, new Date().toISOString()],
    );
  });
}

/* ------------------------------------------------------------- feasibility -------- */

interface FreeSlotRow {
  slot_id: string;
  branch_id: string;
  doctor_id: string;
  specialty: string;
  start_at: Date | string;
  duration_minutes: number;
}

async function loadFreeSlots(db: DbClient, ctx: ClinicContext): Promise<FreeSlotRow[]> {
  return db.query<FreeSlotRow>(
    `SELECT slot_id, branch_id, doctor_id, specialty, start_at, duration_minutes
     FROM slots WHERE status = 'free' AND start_at >= $1 AND start_at < $2
     ORDER BY start_at`,
    [new Date(ctx.demoNowMs).toISOString(), new Date(dayStartMs(addDays(ctx.anchorDate, 8))).toISOString()],
  );
}

export function assessFeasibility(
  request: Pick<UnmetInput, 'specialty' | 'branch_id' | 'preferred_period' | 'preferred_from' | 'preferred_to' | 'required_duration_minutes'>,
  freeSlots: FreeSlotRow[],
): Feasibility {
  const fromMs = dayStartMs(request.preferred_from);
  const toMs = dayStartMs(addDays(request.preferred_to, 1));
  const compatible = freeSlots.filter(
    (slot) => slot.specialty === request.specialty && Number(slot.duration_minutes) >= request.required_duration_minutes,
  );
  const exact = compatible.filter((slot) => {
    const ms = new Date(slot.start_at).getTime();
    if (request.branch_id && slot.branch_id !== request.branch_id) return false;
    if (ms < fromMs || ms >= toMs) return false;
    return request.preferred_period === 'any' || windowOf(ms) === request.preferred_period;
  });
  const examplesSource = exact.length > 0 ? exact : compatible;
  const examples = examplesSource.slice(0, 3).map((slot) => ({
    slot_id: slot.slot_id,
    start_at: new Date(slot.start_at).toISOString(),
    branch_id: slot.branch_id,
    doctor_id: slot.doctor_id,
    duration_minutes: Number(slot.duration_minutes),
  }));
  if (exact.length > 0) {
    return {
      exact: exact.length,
      alternative: compatible.length,
      examples,
      verdict: 'process_gap',
      explanation: `Найдено ${exact.length} свободных слотов, полностью подходящих под запрос: пациента можно записать сразу. Это разрыв процесса записи, а не дефицит мощности.`,
    };
  }
  if (compatible.length > 0) {
    return {
      exact: 0,
      alternative: compatible.length,
      examples,
      verdict: 'alternative_exists',
      explanation: `В запрошенный период/филиал окон нет, но в горизонте 7 дней есть ${compatible.length} свободных слотов этой специальности нужной длительности — можно предложить альтернативу.`,
    };
  }
  return {
    exact: 0,
    alternative: 0,
    examples: [],
    verdict: 'capacity_gap',
    explanation: 'Свободных слотов этой специальности нужной длительности в горизонте 7 дней нет — подтверждённый дефицит мощности.',
  };
}

/* ------------------------------------------------------------------ CRUD ---------- */

export interface UnmetItem {
  id: string;
  patient_ref: string;
  specialty: string;
  specialty_name: string;
  branch_id: string | null;
  preferred_period: string;
  preferred_from: string;
  preferred_to: string;
  required_duration_minutes: number;
  reason_code: string;
  reason_label: string;
  accepts_alternative: boolean;
  channel: string;
  status: string;
  waitlist_entry_id: string | null;
  created_at: string;
  waiting_days: number;
  feasibility: Feasibility;
}

function dateOnly(value: unknown): string {
  if (value instanceof Date) {
    // `date` columns come back as local-midnight Date objects; take the calendar part.
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  return String(value).slice(0, 10);
}

function mapItem(row: Record<string, any>, ctx: ClinicContext, freeSlots: FreeSlotRow[]): UnmetItem {
  const base = {
    specialty: String(row.specialty),
    branch_id: row.branch_id ? String(row.branch_id) : null,
    preferred_period: String(row.preferred_period) as UnmetInput['preferred_period'],
    preferred_from: row.pf ? String(row.pf) : dateOnly(row.preferred_from),
    preferred_to: row.pt ? String(row.pt) : dateOnly(row.preferred_to),
    required_duration_minutes: Number(row.required_duration_minutes),
  };
  return {
    id: String(row.id),
    patient_ref: String(row.patient_ref),
    ...base,
    specialty_name: SPECIALTY_LABELS[base.specialty]?.ru ?? base.specialty,
    reason_code: String(row.reason_code),
    reason_label: reasonLabel(String(row.reason_code)),
    accepts_alternative: Boolean(row.accepts_alternative),
    channel: String(row.channel),
    status: String(row.status),
    waitlist_entry_id: row.waitlist_entry_id ? String(row.waitlist_entry_id) : null,
    created_at: new Date(row.created_at).toISOString(),
    waiting_days: Math.max(0, Math.floor((ctx.demoNowMs - new Date(row.created_at).getTime()) / 86_400_000)),
    feasibility: assessFeasibility(base, freeSlots),
  };
}

export async function registerUnmet(input: UnmetInput, role: string, ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  await ensureUnmetSeed(db, ctx);

  if (input.preferred_to < input.preferred_from) {
    throw new UnmetError('invalid_period', 'Конец периода раньше начала.', 422);
  }
  if (input.preferred_to < ctx.anchorDate) {
    throw new UnmetError('period_in_past', 'Предпочтительный период уже прошёл.', 422);
  }
  const [spec, branch, patient] = await Promise.all([
    db.query(`SELECT 1 FROM specialties WHERE specialty = $1`, [input.specialty]),
    input.branch_id ? db.query(`SELECT 1 FROM branches WHERE branch_id = $1`, [input.branch_id]) : Promise.resolve([1]),
    db.query(`SELECT 1 FROM patients WHERE patient_ref = $1`, [input.patient_ref]),
  ]);
  if (spec.length === 0) throw new UnmetError('unknown_specialty', 'Неизвестная специальность.', 422);
  if (branch.length === 0) throw new UnmetError('unknown_branch', 'Неизвестный филиал.', 422);
  if (patient.length === 0) throw new UnmetError('unknown_patient', 'Пациент с таким кодом не найден (используйте синтетический код PAT-xxxxx).', 422);

  const key = dedupeKey(input);
  const duplicate = await db.query<{ id: string }>(`SELECT id FROM unmet_demand WHERE dedupe_key = $1 AND status = 'open'`, [key]);
  if (duplicate.length > 0) {
    throw new UnmetError('duplicate_request', `Такое обращение уже зарегистрировано (${duplicate[0].id}) и ещё открыто.`, 409, {
      existing_id: duplicate[0].id,
    });
  }

  const id = newId('UNM');
  const nowIso = ctx.demoNow;
  try {
    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO unmet_demand
          (id, dedupe_key, patient_ref, specialty, branch_id, preferred_period, preferred_from, preferred_to,
           required_duration_minutes, reason_code, accepts_alternative, channel, status, created_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'open',$13,$14)`,
        [
          id,
          key,
          input.patient_ref,
          input.specialty,
          input.branch_id,
          input.preferred_period,
          input.preferred_from,
          input.preferred_to,
          input.required_duration_minutes,
          input.reason_code,
          input.accepts_alternative,
          input.channel ?? 'call',
          nowIso,
          role,
        ],
      );
      await tx.query(
        `INSERT INTO audit_events (id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
         VALUES ($1,'unmet_demand',$2,$3,'unmet_register',$4,$5,$6::jsonb,$7)`,
        [
          newId('AUD'),
          id,
          role,
          input.reason_code,
          `Зарегистрирован неудовлетворённый спрос: ${SPECIALTY_LABELS[input.specialty]?.ru ?? input.specialty}, ${input.required_duration_minutes} мин.`,
          JSON.stringify({ patient_ref: input.patient_ref, specialty: input.specialty, branch_id: input.branch_id }),
          auditNow(),
        ],
      );
    });
  } catch (error) {
    // The partial unique index is the last line of defence against a concurrent duplicate.
    if (/uq_unmet_open|duplicate key/i.test(String((error as Error).message))) {
      throw new UnmetError('duplicate_request', 'Такое обращение уже зарегистрировано и ещё открыто.', 409);
    }
    throw error;
  }
  invalidateCache();
  const freeSlots = await loadFreeSlots(db, ctx);
  const rows = await db.query<Record<string, any>>(`SELECT *, to_char(preferred_from, 'YYYY-MM-DD') AS pf, to_char(preferred_to, 'YYYY-MM-DD') AS pt FROM unmet_demand WHERE id = $1`, [id]);
  return mapItem(rows[0], ctx, freeSlots);
}

/** Converts an open request into a waitlist entry, so the slot engine can match it. */
export async function convertUnmetToWaitlist(id: string, role: string, ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const rows = await db.query<Record<string, any>>(`SELECT * FROM unmet_demand WHERE id = $1`, [id]);
  const request = rows[0];
  if (!request) throw new UnmetError('not_found', 'Обращение не найдено.', 404);
  if (request.status !== 'open') {
    throw new UnmetError('not_open', `Обращение уже в статусе «${request.status}».`, 409);
  }
  if (!request.branch_id) {
    throw new UnmetError('branch_required', 'Для листа ожидания нужен конкретный филиал: уточните его у пациента.', 422);
  }
  const nowIso = ctx.demoNow;
  const result = await db.transaction(async (tx) => {
    const claimed = await tx.query<{ id: string }>(
      `UPDATE unmet_demand SET status = 'converted' WHERE id = $1 AND status = 'open' RETURNING id`,
      [id],
    );
    if (claimed.length === 0) throw new UnmetError('not_open', 'Обращение уже обработано.', 409);

    // De-duplicate against the waitlist: reuse an existing live entry for the same need.
    const existing = await tx.query<{ entry_id: string }>(
      `SELECT entry_id FROM waitlist
       WHERE patient_ref = $1 AND specialty = $2 AND branch_id = $3 AND status IN ('active','offered')
       LIMIT 1`,
      [request.patient_ref, request.specialty, request.branch_id],
    );
    let entryId: string;
    let reused = false;
    if (existing.length > 0) {
      entryId = existing[0].entry_id;
      reused = true;
    } else {
      entryId = newId('WL');
      await tx.query(
        `INSERT INTO waitlist (entry_id, patient_ref, branch_id, specialty, required_duration_minutes, created_at,
                               preferred_window, urgency, status, source, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'low','active','unmet_demand',$8)`,
        [
          entryId,
          request.patient_ref,
          request.branch_id,
          request.specialty,
          Number(request.required_duration_minutes),
          // FIFO fairness: the patient keeps the time they first asked, not the conversion time.
          new Date(request.created_at).toISOString(),
          request.preferred_period,
          `Из обращения ${id}`,
        ],
      );
    }
    await tx.query(`UPDATE unmet_demand SET waitlist_entry_id = $2 WHERE id = $1`, [id, entryId]);
    await tx.query(
      `INSERT INTO audit_events (id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
       VALUES ($1,'unmet_demand',$2,$3,'unmet_to_waitlist','converted',$4,$5::jsonb,$6)`,
      [
        newId('AUD'),
        id,
        role,
        reused ? `Обращение связано с существующей заявкой ${entryId}.` : `Создана заявка листа ожидания ${entryId}.`,
        JSON.stringify({ waitlist_entry_id: entryId, reused }),
        auditNow(),
      ],
    );
    return { entry_id: entryId, reused };
  });
  invalidateCache();
  return result;
}

export async function withdrawUnmet(id: string, role: string, ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const updated = await db.transaction(async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `UPDATE unmet_demand SET status = 'withdrawn', resolved_at = $2 WHERE id = $1 AND status = 'open' RETURNING id`,
      [id, ctx.demoNow],
    );
    if (rows.length === 0) return false;
    await tx.query(
      `INSERT INTO audit_events (id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
       VALUES ($1,'unmet_demand',$2,$3,'unmet_withdraw','withdrawn','Пациент отозвал обращение',NULL,$4)`,
      [newId('AUD'), id, role, auditNow()],
    );
    return true;
  });
  if (!updated) throw new UnmetError('not_open', 'Обращение не найдено или уже закрыто.', 409);
  invalidateCache();
  return { id, status: 'withdrawn' };
}

/* --------------------------------------------------------------- overview --------- */

export interface UnmetGapRow {
  specialty: string;
  specialty_name: string;
  open_requests: number;
  demand_minutes: number;
  free_minutes: number;
  free_slots: number;
  gap_minutes: number;
  coverage: number | null;
  capacity_gap_requests: number;
  process_gap_requests: number;
}

export async function getUnmetOverview(
  filters: { branch: string | null; specialty: string | null; status?: string | null },
  ctxIn?: ClinicContext,
) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  await ensureUnmetSeed(db, ctx);
  const status = filters.status && filters.status !== 'all' ? filters.status : null;

  const [rows, freeSlots] = await Promise.all([
    db.query<Record<string, any>>(
      `SELECT *, to_char(preferred_from, 'YYYY-MM-DD') AS pf, to_char(preferred_to, 'YYYY-MM-DD') AS pt
       FROM unmet_demand
       WHERE ($1::text IS NULL OR branch_id = $1 OR branch_id IS NULL)
         AND ($2::text IS NULL OR specialty = $2)
       ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, created_at ASC`,
      [filters.branch, filters.specialty],
    ),
    loadFreeSlots(db, ctx),
  ]);
  const all = rows.map((row) => mapItem(row, ctx, freeSlots));
  const open = all.filter((item) => item.status === 'open');

  const scopedFree = freeSlots.filter(
    (slot) => (!filters.branch || slot.branch_id === filters.branch) && (!filters.specialty || slot.specialty === filters.specialty),
  );
  const gapBySpecialty = new Map<string, UnmetGapRow>();
  for (const item of open) {
    const row =
      gapBySpecialty.get(item.specialty) ??
      ({
        specialty: item.specialty,
        specialty_name: item.specialty_name,
        open_requests: 0,
        demand_minutes: 0,
        free_minutes: 0,
        free_slots: 0,
        gap_minutes: 0,
        coverage: null,
        capacity_gap_requests: 0,
        process_gap_requests: 0,
      } satisfies UnmetGapRow);
    row.open_requests += 1;
    row.demand_minutes += item.required_duration_minutes;
    if (item.feasibility.verdict === 'capacity_gap') row.capacity_gap_requests += 1;
    if (item.feasibility.verdict === 'process_gap') row.process_gap_requests += 1;
    gapBySpecialty.set(item.specialty, row);
  }
  for (const slot of scopedFree) {
    const row = gapBySpecialty.get(slot.specialty);
    if (!row) continue;
    row.free_minutes += Number(slot.duration_minutes);
    row.free_slots += 1;
  }
  const gap = [...gapBySpecialty.values()]
    .map((row) => ({
      ...row,
      gap_minutes: Math.max(0, row.demand_minutes - row.free_minutes),
      coverage: row.demand_minutes > 0 ? Math.min(1, row.free_minutes / row.demand_minutes) : null,
    }))
    .sort((a, b) => b.gap_minutes - a.gap_minutes || b.demand_minutes - a.demand_minutes);

  const byReason = UNMET_REASONS.map((reason) => ({
    code: reason.code,
    label: reason.label,
    count: open.filter((item) => item.reason_code === reason.code).length,
  })).filter((row) => row.count > 0);

  const waits = open.map((item) => item.waiting_days).sort((a, b) => a - b);
  const items = status ? all.filter((item) => item.status === status) : all;

  return {
    items,
    summary: {
      total: all.length,
      open: open.length,
      converted: all.filter((item) => item.status === 'converted').length,
      withdrawn: all.filter((item) => item.status === 'withdrawn').length,
      demand_minutes: open.reduce((sum, item) => sum + item.required_duration_minutes, 0),
      median_waiting_days: waits.length ? waits[Math.floor((waits.length - 1) / 2)] : null,
      max_waiting_days: waits.length ? waits[waits.length - 1] : null,
      accepts_alternative_share: open.length ? open.filter((item) => item.accepts_alternative).length / open.length : null,
      capacity_gap: open.filter((item) => item.feasibility.verdict === 'capacity_gap').length,
      process_gap: open.filter((item) => item.feasibility.verdict === 'process_gap').length,
      alternative_exists: open.filter((item) => item.feasibility.verdict === 'alternative_exists').length,
    },
    gap,
    by_reason: byReason,
    reasons: UNMET_REASONS,
    horizon: { from: ctx.anchorDate, to: addDays(ctx.anchorDate, 7) },
    disclaimer:
      'Показаны только зарегистрированные обращения. Пациенты, не дошедшие до записи, здесь не видны — это нижняя граница спроса, а не полный рыночный спрос.',
  };
}
