/**
 * Deterministic seed loader: synthetic dataset (in-memory) → PostgreSQL.
 *
 * Idempotent by construction (`ON CONFLICT DO NOTHING`), re-runnable in one command,
 * batched to stay far below the 65535 bind-parameter limit.
 */

import type { Dataset } from '../../data/generator';
import type { DbClient } from './index';

export interface SeedResult {
  seededAt: string;
  rows: Record<string, number>;
  durationMs: number;
}

const FK_SAFE_DELETE_ORDER = [
  'patient_requests',
  'unmet_demand',
  'audit_events',
  'outreach_tasks',
  'recommendations',
  'waitlist',
  'slots',
  'appointments',
  'shifts',
  'patients',
  'doctors',
  'rooms',
  'specialties',
  'branches',
];

async function insertBatched(
  db: DbClient,
  table: string,
  columns: string[],
  rows: unknown[][],
  jsonColumns: string[] = [],
): Promise<void> {
  if (rows.length === 0) return;
  const maxParams = 30_000;
  const batchSize = Math.max(1, Math.min(500, Math.floor(maxParams / columns.length)));
  const jsonIdx = new Set(jsonColumns.map((name) => columns.indexOf(name)));

  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    const params: unknown[] = [];
    const valuesSql: string[] = [];
    for (const row of batch) {
      const placeholders: string[] = [];
      row.forEach((value, index) => {
        params.push(value);
        placeholders.push(jsonIdx.has(index) ? `$${params.length}::jsonb` : `$${params.length}`);
      });
      valuesSql.push(`(${placeholders.join(',')})`);
    }
    const sql =
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${valuesSql.join(', ')} ` +
      `ON CONFLICT DO NOTHING`;
    await db.query(sql, params);
  }
}

export async function seedDatabase(db: DbClient, dataset: Dataset): Promise<SeedResult> {
  const started = Date.now();
  const nowIso = new Date().toISOString();

  for (const table of FK_SAFE_DELETE_ORDER) {
    await db.query(`DELETE FROM ${table}`);
  }

  await insertBatched(
    db,
    'branches',
    ['branch_id', 'name_ru', 'name_kz', 'city', 'city_zone', 'active'],
    dataset.branches.map((b) => [b.branch_id, b.name_ru, b.name_kz, b.city, b.city_zone, b.active]),
  );

  await insertBatched(
    db,
    'specialties',
    ['specialty', 'name_ru', 'name_kz', 'default_duration_minutes', 'active'],
    dataset.specialties.map((s) => [s.specialty, s.name_ru, s.name_kz, s.default_duration_minutes, s.active]),
  );

  await insertBatched(
    db,
    'rooms',
    ['room_id', 'branch_id', 'room_type', 'floor', 'active'],
    dataset.rooms.map((r) => [r.room_id, r.branch_id, r.room_type, r.floor, r.active]),
  );

  await insertBatched(
    db,
    'doctors',
    ['doctor_id', 'branch_id', 'specialty', 'display_name_ru', 'display_name_kz', 'room_id', 'shift_template', 'active'],
    dataset.doctors.map((d) => [
      d.doctor_id,
      d.branch_id,
      d.specialty,
      d.display_name_ru,
      d.display_name_kz,
      d.room_id,
      d.shift_template,
      d.active,
    ]),
  );

  await insertBatched(
    db,
    'patients',
    ['patient_ref', 'segment', 'registered_at'],
    dataset.patients.map((p) => [p.patient_ref, p.segment, p.registered_at]),
  );

  await insertBatched(
    db,
    'shifts',
    [
      'shift_id',
      'branch_id',
      'doctor_id',
      'room_id',
      'day',
      'starts_at',
      'ends_at',
      'availability_status',
      'capacity_minutes',
    ],
    dataset.shifts.map((s) => [
      s.shift_id,
      s.branch_id,
      s.doctor_id,
      s.room_id,
      s.day,
      s.starts_at,
      s.ends_at,
      s.availability_status,
      s.capacity_minutes,
    ]),
  );

  await insertBatched(
    db,
    'appointments',
    [
      'appointment_id',
      'branch_id',
      'doctor_id',
      'room_id',
      'specialty',
      'patient_ref',
      'booking_created_at',
      'scheduled_start_at',
      'scheduled_end_at',
      'duration_minutes',
      'status',
      'booking_channel',
      'appointment_type',
      'lead_time_days',
      'previous_no_shows',
      'previous_cancellations',
      'previous_visits',
      'historical_attendance_rate',
      'reminder_sent',
      'confirmation_status',
      'is_new_patient',
      'slot_id',
      'outcome_recorded_at',
    ],
    dataset.appointments.map((a) => [
      a.appointment_id,
      a.branch_id,
      a.doctor_id,
      a.room_id,
      a.specialty,
      a.patient_ref,
      a.booking_created_at,
      a.scheduled_start_at,
      a.scheduled_end_at,
      a.duration_minutes,
      a.status,
      a.booking_channel,
      a.appointment_type,
      a.lead_time_days,
      a.previous_no_shows,
      a.previous_cancellations,
      a.previous_visits,
      a.historical_attendance_rate,
      a.reminder_sent,
      a.confirmation_status,
      a.is_new_patient,
      a.slot_id,
      a.outcome_recorded_at,
    ]),
  );

  await insertBatched(
    db,
    'slots',
    [
      'slot_id',
      'branch_id',
      'doctor_id',
      'room_id',
      'specialty',
      'shift_id',
      'start_at',
      'end_at',
      'duration_minutes',
      'status',
      'appointment_id',
    ],
    dataset.slots.map((s) => [
      s.slot_id,
      s.branch_id,
      s.doctor_id,
      s.room_id,
      s.specialty,
      s.shift_id,
      s.start_at,
      s.end_at,
      s.duration_minutes,
      s.status,
      s.appointment_id,
    ]),
  );

  await insertBatched(
    db,
    'waitlist',
    [
      'entry_id',
      'patient_ref',
      'branch_id',
      'specialty',
      'required_duration_minutes',
      'created_at',
      'preferred_window',
      'preferred_doctor_id',
      'urgency',
      'status',
      'source',
      'note',
    ],
    dataset.waitlist.map((w) => [
      w.entry_id,
      w.patient_ref,
      w.branch_id,
      w.specialty,
      w.required_duration_minutes,
      w.created_at,
      w.preferred_window,
      w.preferred_doctor_id,
      w.urgency,
      w.status,
      w.source,
      w.note,
    ]),
  );

  const metaPairs: Array<[string, string]> = [
    ['seeded_at', nowIso],
    ['anchor_date', dataset.meta.anchor_date],
    ['demo_now', dataset.meta.demo_now],
    ['dataset_version', dataset.meta.dataset_version],
    ['seed', String(dataset.meta.seed)],
    ['generated_at', dataset.meta.generated_at],
    ['history_start', dataset.meta.history_start],
    ['forecast_start', dataset.meta.forecast_start],
    ['forecast_end', dataset.meta.forecast_end],
    ['counts', JSON.stringify(dataset.meta.counts)],
    ['ml_enabled', 'true'],
    ['schema_version', '1'],
  ];

  for (const [key, value] of metaPairs) {
    await db.query(
      `INSERT INTO system_meta (key, value, updated_at) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
      [key, value, nowIso],
    );
  }

  const rows: Record<string, number> = {
    branches: dataset.branches.length,
    specialties: dataset.specialties.length,
    rooms: dataset.rooms.length,
    doctors: dataset.doctors.length,
    shifts: dataset.shifts.length,
    patients: dataset.patients.length,
    appointments: dataset.appointments.length,
    slots: dataset.slots.length,
    waitlist: dataset.waitlist.length,
  };

  return { seededAt: nowIso, rows, durationMs: Date.now() - started };
}
