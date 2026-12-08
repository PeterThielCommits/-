/**
 * Slot & capacity recommendation engine — deterministic and fully explainable.
 *
 * Given free future slots and active waitlist entries it:
 *   1. filters by hard business rules (specialty, branch, future/free, duration, shift/room
 *      window, doctor & room conflicts, patient double-booking);
 *   2. ranks with a transparent weighted score (FIFO first, then preference match);
 *   3. never uses sensitive attributes — no demographic or risk-based deprioritisation;
 *   4. returns the exact constraint checklist so the coordinator can audit the proposal.
 *
 * A mirror implementation for offline analysis lives in `services/optimizer/` and is
 * cross-checked against this module by parity fixtures.
 */

export type Interval = [number, number];

export interface SlotLike {
  slot_id: string;
  branch_id: string;
  doctor_id: string;
  room_id: string;
  specialty: string;
  start_ms: number;
  end_ms: number;
  duration_minutes: number;
  status: string;
  shift_start_ms: number;
  shift_end_ms: number;
  shift_status: string;
}

export interface WaitlistLike {
  entry_id: string;
  patient_ref: string;
  branch_id: string;
  specialty: string;
  required_duration_minutes: number;
  created_ms: number;
  preferred_window: 'morning' | 'afternoon' | 'any' | string;
  preferred_doctor_id: string | null;
  urgency: string;
}

export interface ConflictIndex {
  doctor: Map<string, Interval[]>;
  room: Map<string, Interval[]>;
  patient: Map<string, Interval[]>;
}

export interface ConstraintCheck {
  code: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface ScoredAssignment {
  slot: SlotLike;
  entry: WaitlistLike;
  score: number;
  components: Record<string, number>;
  checks: ConstraintCheck[];
  waiting_days: number;
}

export const CONSTRAINT_LABELS: Record<string, string> = {
  status_free: 'Слот свободен',
  in_future: 'Слот в будущем',
  specialty_match: 'Специальность совпадает',
  branch_match: 'Филиал совпадает',
  duration_fits: 'Длительность слота ≥ требуемой',
  within_shift: 'Слот внутри смены врача и доступности кабинета',
  no_doctor_conflict: 'Нет пересечений у врача',
  no_room_conflict: 'Нет пересечений у кабинета',
  no_patient_conflict: 'У пациента нет другой записи на это время',
};

export function overlaps(a: Interval, b: Interval): boolean {
  return a[0] < b[1] && b[0] < a[1];
}

export function anyOverlap(interval: Interval, list: Interval[] | undefined): Interval | null {
  if (!list) return null;
  for (const item of list) {
    if (overlaps(interval, item)) return item;
  }
  return null;
}

export function buildConflictIndex(
  appointments: Array<{ doctor_id: string; room_id: string; patient_ref: string; start_ms: number; end_ms: number }>,
): ConflictIndex {
  const doctor = new Map<string, Interval[]>();
  const room = new Map<string, Interval[]>();
  const patient = new Map<string, Interval[]>();
  const push = (map: Map<string, Interval[]>, key: string, interval: Interval) => {
    const list = map.get(key);
    if (list) list.push(interval);
    else map.set(key, [interval]);
  };
  for (const appointment of appointments) {
    const interval: Interval = [appointment.start_ms, appointment.end_ms];
    push(doctor, appointment.doctor_id, interval);
    push(room, appointment.room_id, interval);
    push(patient, appointment.patient_ref, interval);
  }
  return { doctor, room, patient };
}

export function windowOf(startMs: number, offsetMinutes = 300): 'morning' | 'afternoon' {
  const hour = new Date(startMs + offsetMinutes * 60_000).getUTCHours();
  return hour < 13 ? 'morning' : 'afternoon';
}

export function evaluateCandidate(
  slot: SlotLike,
  entry: WaitlistLike,
  index: ConflictIndex,
  demoNowMs: number,
  options: { requireSameBranch?: boolean } = {},
): { checks: ConstraintCheck[]; eligible: boolean } {
  const requireSameBranch = options.requireSameBranch ?? true;
  const interval: Interval = [slot.start_ms, slot.end_ms];
  const doctorConflict = anyOverlap(interval, index.doctor.get(slot.doctor_id));
  const roomConflict = anyOverlap(interval, index.room.get(slot.room_id));
  const patientConflict = anyOverlap(interval, index.patient.get(entry.patient_ref));

  const checks: ConstraintCheck[] = [
    {
      code: 'status_free',
      label: CONSTRAINT_LABELS.status_free,
      passed: slot.status === 'free',
      detail: slot.status === 'free' ? 'Статус слота: свободен' : `Статус слота: ${slot.status}`,
    },
    {
      code: 'in_future',
      label: CONSTRAINT_LABELS.in_future,
      passed: slot.start_ms > demoNowMs,
      detail:
        slot.start_ms > demoNowMs
          ? 'Время слота ещё не наступило'
          : 'Слот уже начался или прошёл',
    },
    {
      code: 'specialty_match',
      label: CONSTRAINT_LABELS.specialty_match,
      passed: slot.specialty === entry.specialty,
      detail: `Слот: ${slot.specialty} · заявка: ${entry.specialty}`,
    },
    {
      code: 'branch_match',
      label: CONSTRAINT_LABELS.branch_match,
      passed: !requireSameBranch || slot.branch_id === entry.branch_id,
      detail: `Слот: ${slot.branch_id} · заявка: ${entry.branch_id}`,
    },
    {
      code: 'duration_fits',
      label: CONSTRAINT_LABELS.duration_fits,
      passed: slot.duration_minutes >= entry.required_duration_minutes,
      detail: `Слот ${slot.duration_minutes} мин vs требуется ${entry.required_duration_minutes} мин`,
    },
    {
      code: 'within_shift',
      label: CONSTRAINT_LABELS.within_shift,
      passed:
        slot.shift_status !== 'blocked' &&
        slot.start_ms >= slot.shift_start_ms &&
        slot.end_ms <= slot.shift_end_ms,
      detail:
        slot.start_ms >= slot.shift_start_ms && slot.end_ms <= slot.shift_end_ms
          ? 'Слот полностью внутри активной смены и окна кабинета'
          : 'Слот выходит за пределы смены врача или окна кабинета',
    },
    {
      code: 'no_doctor_conflict',
      label: CONSTRAINT_LABELS.no_doctor_conflict,
      passed: !doctorConflict,
      detail: doctorConflict ? 'Найдено пересечение с другой записью врача' : 'Конфликтов у врача нет',
    },
    {
      code: 'no_room_conflict',
      label: CONSTRAINT_LABELS.no_room_conflict,
      passed: !roomConflict,
      detail: roomConflict ? 'Найдено пересечение по кабинету' : 'Конфликтов по кабинету нет',
    },
    {
      code: 'no_patient_conflict',
      label: CONSTRAINT_LABELS.no_patient_conflict,
      passed: !patientConflict,
      detail: patientConflict ? 'У пациента уже есть запись на это время' : 'Двойной записи пациента нет',
    },
  ];

  return { checks, eligible: checks.every((check) => check.passed) };
}

export function scoreCandidate(
  slot: SlotLike,
  entry: WaitlistLike,
  demoNowMs: number,
  waitingDays: number,
): { score: number; components: Record<string, number> } {
  const waiting = Math.min(waitingDays / 21, 1) * 0.45;
  const windowMatch =
    entry.preferred_window === 'any' || entry.preferred_window === windowOf(slot.start_ms) ? 0.25 : 0;
  const urgency = entry.urgency === 'high' ? 0.1 : entry.urgency === 'medium' ? 0.06 : 0.02;
  const doctorPreference = entry.preferred_doctor_id
    ? slot.doctor_id === entry.preferred_doctor_id
      ? 0.1
      : 0
    : 0.05;
  const speed = Math.max(0, 1 - (slot.start_ms - demoNowMs) / (7 * 86_400_000)) * 0.1;

  const components = {
    waiting_fifo: round(waiting),
    preferred_window: round(windowMatch),
    urgency: round(urgency),
    preferred_doctor: round(doctorPreference),
    earliest_slot: round(speed),
  };
  const score = round(Object.values(components).reduce((sum, value) => sum + value, 0));
  return { score, components };
}

export function waitingDaysOf(entry: WaitlistLike, demoNowMs: number): number {
  return Math.max(0, Math.floor((demoNowMs - entry.created_ms) / 86_400_000));
}

/**
 * FIFO-first greedy assignment: the longest-waiting compatible request wins the best slot.
 * Deterministic — the same inputs always produce the same proposals (no randomness).
 */
export function assignRecommendations(
  entries: WaitlistLike[],
  slots: SlotLike[],
  index: ConflictIndex,
  demoNowMs: number,
  limit = 12,
): ScoredAssignment[] {
  const ordered = [...entries].sort(
    (a, b) => a.created_ms - b.created_ms || a.entry_id.localeCompare(b.entry_id),
  );
  const usedSlots = new Set<string>();
  // A patient with several waitlist entries must not receive two overlapping proposals.
  const patientProposals = new Map<string, Interval[]>();
  const assignments: ScoredAssignment[] = [];

  for (const entry of ordered) {
    if (assignments.length >= limit) break;
    const waitingDays = waitingDaysOf(entry, demoNowMs);
    const candidates: ScoredAssignment[] = [];

    for (const slot of slots) {
      if (usedSlots.has(slot.slot_id)) continue;
      if (slot.specialty !== entry.specialty) continue;
      if (slot.branch_id !== entry.branch_id) continue;
      if (slot.duration_minutes < entry.required_duration_minutes) continue;
      if (anyOverlap([slot.start_ms, slot.end_ms], patientProposals.get(entry.patient_ref))) continue;
      const { checks, eligible } = evaluateCandidate(slot, entry, index, demoNowMs);
      if (!eligible) continue;
      const { score, components } = scoreCandidate(slot, entry, demoNowMs, waitingDays);
      candidates.push({
        slot,
        entry,
        score,
        components,
        checks,
        waiting_days: waitingDays,
      });
    }

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => b.score - a.score || a.slot.start_ms - b.slot.start_ms);
    const best = candidates[0];
    usedSlots.add(best.slot.slot_id);
    const proposed = patientProposals.get(entry.patient_ref) ?? [];
    proposed.push([best.slot.start_ms, best.slot.end_ms]);
    patientProposals.set(entry.patient_ref, proposed);
    assignments.push(best);
  }

  return assignments.sort((a, b) => b.score - a.score || b.waiting_days - a.waiting_days);
}

export function describeRationale(
  assignment: ScoredAssignment,
  labels: { doctor: string; branch: string; room: string; specialty: string; slotLabel: string },
): string {
  const passed = assignment.checks.filter((check) => check.passed).length;
  return (
    `Заявка ${assignment.entry.entry_id} ожидает ${assignment.waiting_days} дн. ` +
    `Предложен слот ${labels.slotLabel} (${labels.specialty}, ${labels.branch}, ${labels.doctor}, ${labels.room}). ` +
    `Пройдено ${passed}/${assignment.checks.length} ограничений. ` +
    `Приоритет FIFO сохранён: более ранние заявки рассматриваются первыми.`
  );
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
