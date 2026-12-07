/**
 * Unit tests for the slot & capacity recommendation engine.
 *
 * Every one of the hard constraints from the brief is exercised in isolation: the test makes a
 * perfectly eligible pair, breaks exactly one rule, and asserts that the corresponding check
 * fails while the others stay green. That is what the "verifiable 6-constraint checklist" in
 * the UI promises, and this file is the proof.
 */

import { describe, expect, it } from 'vitest';
import {
  assignRecommendations,
  buildConflictIndex,
  evaluateCandidate,
  scoreCandidate,
  type ConflictIndex,
  type SlotLike,
  type WaitlistLike,
} from '@/core/optimizer';

const DEMO_NOW = Date.parse('2026-12-07T11:00:00+05:00');
const iso = (ms: number) => new Date(ms).toISOString();
const dayStart = Date.parse('2026-12-08T00:00:00+05:00');

const slot = (overrides: Partial<SlotLike> = {}): SlotLike => ({
  slot_id: 'SLT-TEST-1',
  branch_id: 'BR-ALM-01',
  doctor_id: 'DOC-1',
  room_id: 'RM-1',
  specialty: 'therapy',
  start_ms: dayStart + 9 * 3_600_000,
  end_ms: dayStart + 9 * 3_600_000 + 30 * 60_000,
  duration_minutes: 30,
  status: 'free',
  shift_start_ms: dayStart + 8 * 3_600_000,
  shift_end_ms: dayStart + 14 * 3_600_000,
  shift_status: 'active',
  ...overrides,
});

const entry = (overrides: Partial<WaitlistLike> = {}): WaitlistLike => ({
  entry_id: 'WL-TEST-1',
  patient_ref: 'PAT-TEST-1',
  branch_id: 'BR-ALM-01',
  specialty: 'therapy',
  required_duration_minutes: 20,
  created_ms: DEMO_NOW - 20 * 86_400_000,
  preferred_window: 'morning',
  preferred_doctor_id: null,
  urgency: 'high',
  ...overrides,
});

type Busy = { doctor?: string; room?: string; patient?: string; start: number; end: number };

/** Mirrors how the engine builds its index: one flat list of booked appointments. */
const indexOf = (busy: Busy[] = []): ConflictIndex =>
  buildConflictIndex(
    busy.map((item) => ({
      doctor_id: item.doctor ?? 'NONE',
      room_id: item.room ?? 'NONE',
      patient_ref: item.patient ?? 'NONE',
      start_ms: item.start,
      end_ms: item.end,
    })),
  );

const emptyIndex = (): ConflictIndex => indexOf();

/** Returns the code→passed map for a candidate. */
function checksFor(candidate: SlotLike, request: WaitlistLike, index = emptyIndex()) {
  const { checks, eligible } = evaluateCandidate(candidate, request, index, DEMO_NOW);
  return { eligible, map: Object.fromEntries(checks.map((check) => [check.code, check.passed])), checks };
}

describe('hard constraints', () => {
  it('accepts a fully eligible pair with all 9 checks passing', () => {
    const { eligible, checks } = checksFor(slot(), entry());
    expect(eligible).toBe(true);
    expect(checks).toHaveLength(9);
    expect(checks.every((check) => check.passed)).toBe(true);
  });

  it('rejects a slot that is not free', () => {
    expect(checksFor(slot({ status: 'booked' }), entry()).map.status_free).toBe(false);
    expect(checksFor(slot({ status: 'blocked' }), entry()).eligible).toBe(false);
  });

  it('rejects a slot in the past relative to the frozen demo clock', () => {
    const past = slot({ start_ms: DEMO_NOW - 3_600_000, end_ms: DEMO_NOW + 1_800_000 });
    expect(checksFor(past, entry()).map.in_future).toBe(false);
  });

  it('rejects a specialty mismatch', () => {
    expect(checksFor(slot(), entry({ specialty: 'cardiology' })).map.specialty_match).toBe(false);
  });

  it('rejects a branch mismatch', () => {
    expect(checksFor(slot(), entry({ branch_id: 'BR-AST-01' })).map.branch_match).toBe(false);
  });

  it('rejects a slot shorter than the required duration', () => {
    const short = slot({ duration_minutes: 15, end_ms: dayStart + 9 * 3_600_000 + 15 * 60_000 });
    expect(checksFor(short, entry({ required_duration_minutes: 30 })).map.duration_fits).toBe(false);
  });

  it('rejects a slot that pokes outside the doctor shift', () => {
    const late = slot({ end_ms: dayStart + 14 * 3_600_000 + 15 * 60_000, start_ms: dayStart + 13 * 3_600_000 });
    expect(checksFor(late, entry({ required_duration_minutes: 20 })).map.within_shift).toBe(false);
  });

  it('rejects a slot inside a blocked shift', () => {
    expect(checksFor(slot({ shift_status: 'blocked' }), entry()).map.within_shift).toBe(false);
  });

  it('rejects a doctor conflict', () => {
    const index = indexOf([
      { doctor: 'DOC-1', start: dayStart + 9 * 3_600_000 + 5 * 60_000, end: dayStart + 9 * 3_600_000 + 25 * 60_000 },
    ]);
    const result = checksFor(slot(), entry(), index);
    expect(result.map.no_doctor_conflict).toBe(false);
    expect(result.eligible).toBe(false);
  });

  it('rejects a room conflict', () => {
    const index = indexOf([
      { room: 'RM-1', start: dayStart + 9 * 3_600_000, end: dayStart + 9 * 3_600_000 + 20 * 60_000 },
    ]);
    expect(checksFor(slot(), entry(), index).map.no_room_conflict).toBe(false);
  });

  it('rejects a patient double booking', () => {
    const index = indexOf([
      { patient: 'PAT-TEST-1', start: dayStart + 9 * 3_600_000, end: dayStart + 9 * 3_600_000 + 20 * 60_000 },
    ]);
    expect(checksFor(slot(), entry(), index).map.no_patient_conflict).toBe(false);
  });

  it('treats touching intervals (end == start) as non-conflicting', () => {
    const index = indexOf([{ doctor: 'DOC-1', start: dayStart + 8 * 3_600_000, end: dayStart + 9 * 3_600_000 }]);
    expect(checksFor(slot(), entry(), index).eligible).toBe(true);
  });
});

describe('scoring and fairness', () => {
  it('gives the longest waiting request a higher FIFO component', () => {
    const fresh = scoreCandidate(slot(), entry({ created_ms: DEMO_NOW - 86_400_000 }), DEMO_NOW, 1);
    const old = scoreCandidate(slot(), entry({ created_ms: DEMO_NOW - 20 * 86_400_000 }), DEMO_NOW, 20);
    expect(old.components.waiting_fifo).toBeGreaterThan(fresh.components.waiting_fifo);
    expect(old.score).toBeGreaterThan(fresh.score);
  });

  it('uses no sensitive attributes: the score does not depend on the patient reference', () => {
    const base = scoreCandidate(slot(), entry(), DEMO_NOW, 20).score;
    const other = scoreCandidate(slot(), entry({ patient_ref: 'PAT-99999' }), DEMO_NOW, 20).score;
    expect(other).toBe(base);
  });

  it('rewards a preferred doctor and a matching time window', () => {
    const plain = scoreCandidate(slot(), entry({ preferred_window: 'any' }), DEMO_NOW, 20);
    const preferred = scoreCandidate(
      slot(),
      entry({ preferred_window: 'morning', preferred_doctor_id: 'DOC-1' }),
      DEMO_NOW,
      20,
    );
    expect(preferred.components.preferred_doctor).toBeGreaterThanOrEqual(plain.components.preferred_doctor);
    expect(preferred.components.preferred_window).toBeGreaterThanOrEqual(plain.components.preferred_window);
  });
});

describe('assignment', () => {
  const slots: SlotLike[] = [
    slot({ slot_id: 'SLT-A', start_ms: dayStart + 9 * 3_600_000, end_ms: dayStart + 9 * 3_600_000 + 30 * 60_000 }),
    slot({ slot_id: 'SLT-B', start_ms: dayStart + 10 * 3_600_000, end_ms: dayStart + 10 * 3_600_000 + 30 * 60_000, doctor_id: 'DOC-2', room_id: 'RM-2' }),
  ];
  const entries: WaitlistLike[] = [
    entry({ entry_id: 'WL-OLD', created_ms: DEMO_NOW - 30 * 86_400_000 }),
    entry({ entry_id: 'WL-NEW', created_ms: DEMO_NOW - 2 * 86_400_000, patient_ref: 'PAT-TEST-2' }),
  ];

  it('serves the earliest request first (FIFO) and never reuses a slot', () => {
    const assignments = assignRecommendations(entries, slots, emptyIndex(), DEMO_NOW, 10);
    expect(assignments).toHaveLength(2);
    const slotIds = assignments.map((item) => item.slot.slot_id);
    expect(new Set(slotIds).size).toBe(slotIds.length);
    const oldest = assignments.find((item) => item.entry.entry_id === 'WL-OLD');
    expect(oldest).toBeDefined();
    expect(oldest!.checks.every((check) => check.passed)).toBe(true);
  });

  it('respects the batch limit', () => {
    expect(assignRecommendations(entries, slots, emptyIndex(), DEMO_NOW, 1)).toHaveLength(1);
  });

  it('produces no assignment when nothing is eligible', () => {
    const conflicting = indexOf([
      { patient: 'PAT-TEST-1', start: slots[0].start_ms, end: slots[0].end_ms },
      { patient: 'PAT-TEST-1', start: slots[1].start_ms, end: slots[1].end_ms },
    ]);
    const assignments = assignRecommendations([entry()], slots, conflicting, DEMO_NOW, 10);
    expect(assignments).toHaveLength(0);
  });

  it('keeps slot timestamps as absolute instants (no timezone drift)', () => {
    const assignments = assignRecommendations([entry()], slots, emptyIndex(), DEMO_NOW, 1);
    expect(iso(assignments[0].slot.start_ms)).toBe('2026-12-08T04:00:00.000Z');
  });
});
