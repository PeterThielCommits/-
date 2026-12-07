/**
 * `npx tsx scripts/export-optimizer-fixtures.ts`
 *
 * Экспортирует контрольный набор пар «заявка ↔ слот» вместе с результатами TypeScript-движка
 * (9 ограничений + score). Независимая Python-реализация (`services/optimizer/parity_check.py`)
 * пересчитывает их и сравнивает — это ловит дрейф спецификации между UI и эталоном.
 *
 * Набор намеренно содержит и валидные, и заведомо невалидные пары (занятый слот, прошедшее
 * время, чужая специальность, короткий слот, конфликт врача), иначе паритет проверялся бы
 * только на «удобных» данных.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { getDb, ensureReady } from '../src/lib/db';
import {
  buildConflictIndex,
  evaluateCandidate,
  scoreCandidate,
  waitingDaysOf,
  type SlotLike,
  type WaitlistLike,
  type ConflictIndex,
  type Interval,
} from '../src/core/optimizer';
import { assertNoDevServer } from '../src/lib/db/preflight';

const OUT = resolve(__dirname, '../../../services/optimizer/fixtures.json');
const DEMO_NOW_MS = Date.parse('2026-12-07T11:00:00+05:00');
const SAMPLE = 60;

interface SlotRow {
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

interface EntryRow {
  entry_id: string;
  patient_ref: string;
  branch_id: string;
  specialty: string;
  required_duration_minutes: number;
  created_ms: number;
  preferred_window: string;
  preferred_doctor_id: string | null;
  urgency: string;
}

interface BusyRow {
  doctor_id: string;
  room_id: string;
  patient_ref: string;
  start_ms: number;
  end_ms: number;
}

async function main() {
  await assertNoDevServer();
  await ensureReady();
  const db = await getDb();

  const slots = await db.query<SlotRow>(
    `SELECT s.slot_id, s.branch_id, s.doctor_id, s.room_id, s.specialty,
            (EXTRACT(EPOCH FROM s.start_at) * 1000)::bigint::float8 AS start_ms,
            (EXTRACT(EPOCH FROM s.end_at) * 1000)::bigint::float8 AS end_ms,
            s.duration_minutes, s.status,
            (EXTRACT(EPOCH FROM sh.starts_at) * 1000)::bigint::float8 AS shift_start_ms,
            (EXTRACT(EPOCH FROM sh.ends_at) * 1000)::bigint::float8 AS shift_end_ms,
            sh.availability_status AS shift_status
       FROM slots s
       JOIN shifts sh ON sh.shift_id = s.shift_id
      ORDER BY s.slot_id`,
  );
  const entries = await db.query<EntryRow>(
    `SELECT entry_id, patient_ref, branch_id, specialty, required_duration_minutes,
            (EXTRACT(EPOCH FROM created_at) * 1000)::bigint::float8 AS created_ms,
            preferred_window, preferred_doctor_id, urgency
       FROM waitlist WHERE status = 'active' ORDER BY entry_id`,
  );
  const busy = await db.query<BusyRow>(
    `SELECT doctor_id, room_id, patient_ref,
            (EXTRACT(EPOCH FROM scheduled_start_at) * 1000)::bigint::float8 AS start_ms,
            (EXTRACT(EPOCH FROM scheduled_end_at) * 1000)::bigint::float8 AS end_ms
       FROM appointments WHERE status <> 'cancelled'`,
  );

  // Тот же индекс занятости, что строит продакшен-код.
  const index: ConflictIndex = buildConflictIndex(
    busy.map((row) => ({ ...row })) as unknown as Array<{
      doctor_id: string;
      room_id: string;
      patient_ref: string;
      start_ms: number;
      end_ms: number;
    }>,
  );

  const toSlot = (row: SlotRow): SlotLike => ({ ...row, status: row.status });
  const toEntry = (row: EntryRow): WaitlistLike => ({
    ...row,
    preferred_window: row.preferred_window as WaitlistLike['preferred_window'],
  });

  const cases: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  const failuresByCode = new Map<string, Record<string, unknown>>();
  let eligibleCount = 0;

  const record = (slot: SlotLike, entry: WaitlistLike) => {
    const key = `${entry.entry_id}:${slot.slot_id}`;
    if (seen.has(key)) return;
    seen.add(key);
    const { checks, eligible } = evaluateCandidate(slot, entry, index, DEMO_NOW_MS);
    const waitingDays = waitingDaysOf(entry, DEMO_NOW_MS);
    const { score, components } = scoreCandidate(slot, entry, DEMO_NOW_MS, waitingDays);
    const item = {
      input: { slot, entry, demo_now_ms: DEMO_NOW_MS },
      expected: {
        eligible,
        checks: Object.fromEntries(checks.map((check) => [check.code, check.passed])),
        score,
        components,
        waiting_days: waitingDays,
      },
    };
    if (eligible && eligibleCount < 30) {
      eligibleCount += 1;
      cases.push(item);
      return;
    }
    // По одному «чистому» контрпримеру на каждое ограничение: падает только этот код.
    const failed = checks.filter((check) => !check.passed);
    if (failed.length === 1 && !failuresByCode.has(failed[0].code)) {
      failuresByCode.set(failed[0].code, item);
    }
  };

  // 1) Все допустимые пары (по одной на заявку, затем добор до 30).
  for (const entryRow of entries) {
    const entry = toEntry(entryRow);
    for (const slotRow of slots) {
      if (eligibleCount >= 30) break;
      if (slotRow.specialty !== entry.specialty || slotRow.branch_id !== entry.branch_id) continue;
      record(toSlot(slotRow), entry);
    }
  }

  // 2) Контрпримеры: занятый слот, чужой филиал/специальность, короткий слот, прошедшее время.
  for (const entryRow of entries) {
    const entry = toEntry(entryRow);
    for (const slotRow of slots) {
      if (failuresByCode.size >= 9) break;
      record(toSlot(slotRow), entry);
    }
    if (failuresByCode.size >= 9) break;
  }

  cases.push(...failuresByCode.values());
  for (const item of cases) {
    void item;
  }

  // В фикстуры попадают только интервалы занятости, которые реально влияют на отобранные пары —
  // иначе файл раздувается до мегабайт и становится нечитаемым на ревью.
  const doctors = new Set<string>();
  const rooms = new Set<string>();
  const patients = new Set<string>();
  for (const item of cases) {
    const input = item.input as { slot: SlotLike; entry: WaitlistLike };
    doctors.add(input.slot.doctor_id);
    rooms.add(input.slot.room_id);
    patients.add(input.entry.patient_ref);
  }
  const relevantBusy = busy.filter(
    (row) => doctors.has(row.doctor_id) || rooms.has(row.room_id) || patients.has(row.patient_ref),
  );

  const payload = {
    spec_version: 'optimizer-1.0.0',
    generated_by: 'apps/web/scripts/export-optimizer-fixtures.ts',
    demo_now_ms: DEMO_NOW_MS,
    // Компактный формат: [doctor_id, room_id, patient_ref, start_ms, end_ms].
    busy_format: 'tuple[doctor_id,room_id,patient_ref,start_ms,end_ms]',
    busy: relevantBusy.map((row) => [row.doctor_id, row.room_id, row.patient_ref, row.start_ms, row.end_ms]),
    cases,
  };

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(payload));
  const failing = payload.cases.filter((item: any) => !item.expected.eligible).length;
  console.log(
    `[optimizer] fixtures: ${payload.cases.length} cases (${failing} deliberately ineligible), ` +
      `busy intervals: ${busy.length} → ${OUT}`,
  );
  process.exit(0);
}

main().catch((error) => {
  console.error('[optimizer] failed:', error);
  process.exit(1);
});
