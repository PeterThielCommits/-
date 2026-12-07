/** Capacity & slots: doctor/room utilisation heatmap, free windows and coverage gaps. */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import type { Filters } from './filters';
import { SPECIALTY_LABELS } from './config';
import { addDays, dayKey, dayStartMs } from '../lib/time';
import { clinicDay } from './sql';

export interface DoctorDayCell {
  day: string;
  doctor_id: string;
  doctor_name: string;
  specialty: string;
  specialty_name: string;
  branch_id: string;
  available_minutes: number;
  booked_minutes: number;
  utilization: number | null;
  is_working: boolean;
}

export interface CapacityResponse {
  meta: { from: string; to: string; demo_now: string; ml_enabled: boolean };
  days: string[];
  heatmap: DoctorDayCell[];
  rooms: Array<{
    room_id: string;
    room_type: string;
    branch_id: string;
    available_minutes: number;
    booked_minutes: number;
    utilization: number | null;
  }>;
  free_windows: Array<{
    slot_id: string;
    date: string;
    start_at: string;
    end_at: string;
    duration_minutes: number;
    doctor_name: string;
    doctor_id: string;
    specialty: string;
    specialty_name: string;
    branch_name: string;
    room_id: string;
  }>;
  by_specialty: Array<{
    specialty: string;
    specialty_name: string;
    available_minutes: number;
    booked_minutes: number;
    utilization: number | null;
    free_slots: number;
    free_minutes: number;
  }>;
  summary: {
    available_minutes: number;
    booked_minutes: number;
    utilization: number | null;
    free_slots: number;
    free_minutes: number;
    blocked_slots: number;
    overbooked_days: number;
    underbooked_days: number;
  };
  warnings: string[];
}

const number = (value: unknown) => Number(value ?? 0);

export async function getCapacity(filters: Filters, ctxIn?: ClinicContext): Promise<CapacityResponse> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();

  // Capacity window: today (remaining hours) + the full 7-day recommendation horizon.
  const today = dayKey(ctx.demoNowMs);
  const fromIso = new Date(dayStartMs(today)).toISOString();
  const toIso = new Date(dayStartMs(addDays(ctx.anchorDate, 8))).toISOString();

  const shiftRows = await db.query<Record<string, unknown>>(
    `SELECT ${clinicDay('s.starts_at')} AS day, s.doctor_id, s.branch_id, s.room_id,
            d.display_name_ru AS doctor_name, d.specialty,
            COALESCE(sum(s.capacity_minutes), 0)::int AS available_minutes
     FROM shifts s JOIN doctors d ON d.doctor_id = s.doctor_id
     WHERE s.starts_at >= $1 AND s.starts_at < $2
       AND ($3::text IS NULL OR s.branch_id = $3)
       AND ($4::text IS NULL OR d.specialty = $4)
     GROUP BY 1, 2, 3, 4, 5, 6
     ORDER BY 1, 5`,
    [fromIso, toIso, filters.branch, filters.specialty],
  );

  const bookedRows = await db.query<Record<string, unknown>>(
    `SELECT ${clinicDay('a.scheduled_start_at')} AS day, a.doctor_id,
            COALESCE(sum(a.duration_minutes), 0)::int AS booked_minutes
     FROM appointments a
     WHERE a.status IN ('scheduled', 'attended', 'no_show')
       AND a.scheduled_start_at >= $1 AND a.scheduled_start_at < $2
       AND ($3::text IS NULL OR a.branch_id = $3)
       AND ($4::text IS NULL OR a.specialty = $4)
     GROUP BY 1, 2`,
    [fromIso, toIso, filters.branch, filters.specialty],
  );
  const bookedMap = new Map(bookedRows.map((row) => [`${row.doctor_id}|${row.day}`, number(row.booked_minutes)]));

  const days: string[] = [];
  for (let offset = 0; offset < 8; offset += 1) days.push(addDays(today, offset));

  const heatmap: DoctorDayCell[] = [];
  for (const row of shiftRows) {
    const available = number(row.available_minutes);
    const booked = bookedMap.get(`${row.doctor_id}|${row.day}`) ?? 0;
    heatmap.push({
      day: String(row.day),
      doctor_id: String(row.doctor_id),
      doctor_name: String(row.doctor_name),
      specialty: String(row.specialty),
      specialty_name: SPECIALTY_LABELS[String(row.specialty)]?.ru ?? String(row.specialty),
      branch_id: String(row.branch_id),
      available_minutes: available,
      booked_minutes: booked,
      utilization: available > 0 ? booked / available : null,
      is_working: true,
    });
  }
  const roomRows = await db.query<Record<string, unknown>>(
    `SELECT s.room_id, r.room_type, s.branch_id,
            COALESCE(sum(s.capacity_minutes), 0)::int AS available_minutes
     FROM shifts s JOIN rooms r ON r.room_id = s.room_id
     WHERE s.starts_at >= $1 AND s.starts_at < $2
       AND ($3::text IS NULL OR s.branch_id = $3)
     GROUP BY 1, 2, 3 ORDER BY 1`,
    [fromIso, toIso, filters.branch],
  );
  const roomBooked = await db.query<Record<string, unknown>>(
    `SELECT room_id, COALESCE(sum(duration_minutes), 0)::int AS booked_minutes
     FROM appointments
     WHERE status IN ('scheduled', 'attended', 'no_show')
       AND scheduled_start_at >= $1 AND scheduled_start_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
     GROUP BY 1`,
    [fromIso, toIso, filters.branch],
  );
  const roomBookedMap = new Map(roomBooked.map((row) => [String(row.room_id), number(row.booked_minutes)]));

  const freeRows = await db.query<Record<string, unknown>>(
    `SELECT s.slot_id, ${clinicDay('s.start_at')} AS clinic_day, s.start_at, s.end_at, s.duration_minutes,
            s.doctor_id, s.room_id, s.specialty, b.name_ru AS branch_name, d.display_name_ru AS doctor_name
     FROM slots s
     JOIN branches b ON b.branch_id = s.branch_id
     JOIN doctors d ON d.doctor_id = s.doctor_id
     WHERE s.status = 'free' AND s.start_at >= $1 AND s.start_at < $2
       AND ($3::text IS NULL OR s.branch_id = $3)
       AND ($4::text IS NULL OR s.specialty = $4)
     ORDER BY s.start_at ASC
     LIMIT 60`,
    [fromIso, toIso, filters.branch, filters.specialty],
  );

  const slotAgg = await db.query<Record<string, unknown>>(
    `SELECT specialty,
            count(*) FILTER (WHERE status = 'free')::int AS free_slots,
            COALESCE(sum(duration_minutes) FILTER (WHERE status = 'free'), 0)::int AS free_minutes,
            count(*) FILTER (WHERE status = 'blocked')::int AS blocked
     FROM slots
     WHERE start_at >= $1 AND start_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
       AND ($4::text IS NULL OR specialty = $4)
     GROUP BY 1 ORDER BY 1`,
    [fromIso, toIso, filters.branch, filters.specialty],
  );
  const slotMap = new Map(slotAgg.map((row) => [String(row.specialty), row]));

  const bySpecialty = await db.query<Record<string, unknown>>(
    `SELECT d.specialty, COALESCE(sum(s.capacity_minutes), 0)::int AS available_minutes
     FROM shifts s JOIN doctors d ON d.doctor_id = s.doctor_id
     WHERE s.starts_at >= $1 AND s.starts_at < $2
       AND ($3::text IS NULL OR s.branch_id = $3)
       AND ($4::text IS NULL OR d.specialty = $4)
     GROUP BY 1 ORDER BY 1`,
    [fromIso, toIso, filters.branch, filters.specialty],
  );
  const specialtyBooked = await db.query<Record<string, unknown>>(
    `SELECT specialty, COALESCE(sum(duration_minutes), 0)::int AS booked_minutes
     FROM appointments
     WHERE status IN ('scheduled','attended','no_show')
       AND scheduled_start_at >= $1 AND scheduled_start_at < $2
       AND ($3::text IS NULL OR branch_id = $3)
       AND ($4::text IS NULL OR specialty = $4)
     GROUP BY 1`,
    [fromIso, toIso, filters.branch, filters.specialty],
  );
  const specialtyBookedMap = new Map(
    specialtyBooked.map((row) => [String(row.specialty), number(row.booked_minutes)]),
  );

  const summaryRows = await db.query<Record<string, unknown>>(
    `SELECT
       (SELECT COALESCE(sum(capacity_minutes), 0)::int FROM shifts s
         WHERE s.starts_at >= $1 AND s.starts_at < $2 AND ($3::text IS NULL OR s.branch_id = $3)) AS available_minutes,
       (SELECT COALESCE(sum(duration_minutes), 0)::int FROM appointments a
         WHERE a.status IN ('scheduled','attended','no_show') AND a.scheduled_start_at >= $1 AND a.scheduled_start_at < $2
           AND ($3::text IS NULL OR a.branch_id = $3) AND ($4::text IS NULL OR a.specialty = $4)) AS booked_minutes,
       (SELECT count(*)::int FROM slots WHERE status = 'free' AND start_at >= $1 AND start_at < $2
           AND ($3::text IS NULL OR branch_id = $3) AND ($4::text IS NULL OR specialty = $4)) AS free_slots,
       (SELECT COALESCE(sum(duration_minutes), 0)::int FROM slots WHERE status = 'free' AND start_at >= $1 AND start_at < $2
           AND ($3::text IS NULL OR branch_id = $3) AND ($4::text IS NULL OR specialty = $4)) AS free_minutes,
       (SELECT count(*)::int FROM slots WHERE status = 'blocked' AND start_at >= $1 AND start_at < $2
           AND ($3::text IS NULL OR branch_id = $3)) AS blocked_slots`,
    [fromIso, toIso, filters.branch, filters.specialty],
  );
  const summaryRow = summaryRows[0] ?? {};

  const dayUtilization = new Map<string, { available: number; booked: number }>();
  for (const row of shiftRows) {
    const key = String(row.day);
    const bucket = dayUtilization.get(key) ?? { available: 0, booked: 0 };
    bucket.available += number(row.available_minutes);
    bucket.booked += bookedMap.get(`${row.doctor_id}|${row.day}`) ?? 0;
    dayUtilization.set(key, bucket);
  }
  const overbookedDays = [...dayUtilization.values()].filter(
    (day) => day.available > 0 && day.booked / day.available >= 0.9,
  ).length;
  const underbookedDays = [...dayUtilization.values()].filter(
    (day) => day.available > 0 && day.booked / day.available < 0.55,
  ).length;

  const availableTotal = number(summaryRow.available_minutes);

  return {
    meta: {
      from: today,
      to: addDays(ctx.anchorDate, 7),
      demo_now: ctx.demoNow,
      ml_enabled: ctx.mlEnabled,
    },
    days,
    heatmap,
    rooms: roomRows.map((row) => {
      const available = number(row.available_minutes);
      const booked = roomBookedMap.get(String(row.room_id)) ?? 0;
      return {
        room_id: String(row.room_id),
        room_type: String(row.room_type),
        branch_id: String(row.branch_id),
        available_minutes: available,
        booked_minutes: booked,
        utilization: available > 0 ? booked / available : null,
      };
    }),
    free_windows: freeRows.map((row) => ({
      slot_id: String(row.slot_id),
      date: String(row.clinic_day),
      start_at: new Date(row.start_at as string).toISOString(),
      end_at: new Date(row.end_at as string).toISOString(),
      duration_minutes: number(row.duration_minutes),
      doctor_name: String(row.doctor_name),
      doctor_id: String(row.doctor_id),
      specialty: String(row.specialty),
      specialty_name: SPECIALTY_LABELS[String(row.specialty)]?.ru ?? String(row.specialty),
      branch_name: String(row.branch_name),
      room_id: String(row.room_id),
    })),
    by_specialty: bySpecialty.map((row) => {
      const available = number(row.available_minutes);
      const booked = specialtyBookedMap.get(String(row.specialty)) ?? 0;
      const slotRow = slotMap.get(String(row.specialty));
      return {
        specialty: String(row.specialty),
        specialty_name: SPECIALTY_LABELS[String(row.specialty)]?.ru ?? String(row.specialty),
        available_minutes: available,
        booked_minutes: booked,
        utilization: available > 0 ? booked / available : null,
        free_slots: number(slotRow?.free_slots),
        free_minutes: number(slotRow?.free_minutes),
      };
    }),
    summary: {
      available_minutes: availableTotal,
      booked_minutes: number(summaryRow.booked_minutes),
      utilization: availableTotal > 0 ? number(summaryRow.booked_minutes) / availableTotal : null,
      free_slots: number(summaryRow.free_slots),
      free_minutes: number(summaryRow.free_minutes),
      blocked_slots: number(summaryRow.blocked_slots),
      overbooked_days: overbookedDays,
      underbooked_days: underbookedDays,
    },
    warnings: filters.warnings,
  };
}

