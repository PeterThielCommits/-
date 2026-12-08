/** Appointment registry: server-side filtering, pagination, sorting and risk enrichment. */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import type { AppointmentQuery, Filters } from './filters';
import { appointmentToRiskInput, predictRisk, type RiskPrediction } from './risk';
import { CHANNEL_LABELS, SPECIALTY_LABELS, STATUS_LABELS } from './config';
import { clinicDay } from './sql';

export interface AppointmentItem {
  appointment_id: string;
  patient_ref: string;
  branch_id: string;
  branch_name: string;
  doctor_id: string;
  doctor_name: string;
  room_id: string;
  specialty: string;
  specialty_name: string;
  booking_created_at: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  duration_minutes: number;
  status: string;
  status_label: string;
  booking_channel: string;
  channel_label: string;
  appointment_type: string;
  lead_time_days: number;
  previous_no_shows: number;
  previous_cancellations: number;
  previous_visits: number;
  historical_attendance_rate: number | null;
  reminder_sent: boolean;
  confirmation_status: string;
  is_new_patient: boolean;
  risk: RiskPrediction | null;
}

export interface AppointmentsResponse {
  items: AppointmentItem[];
  pagination: { page: number; page_size: number; total: number; pages: number };
  summary: {
    total: number;
    scheduled: number;
    no_show: number;
    attended: number;
    cancelled: number;
    high_risk: number;
  };
  filters: { from: string; to: string; branch: string | null; specialty: string | null; scope: string; risk: string; status: string };
  ml_available: boolean;
  warnings: string[];
}

function mapRow(row: Record<string, any>): Omit<AppointmentItem, 'risk'> {
  const attendance = row.historical_attendance_rate;
  return {
    appointment_id: String(row.appointment_id),
    patient_ref: String(row.patient_ref),
    branch_id: String(row.branch_id),
    branch_name: String(row.branch_name ?? ''),
    doctor_id: String(row.doctor_id),
    doctor_name: String(row.doctor_name ?? ''),
    room_id: String(row.room_id),
    specialty: String(row.specialty),
    specialty_name: SPECIALTY_LABELS[String(row.specialty)]?.ru ?? String(row.specialty),
    booking_created_at: new Date(row.booking_created_at).toISOString(),
    scheduled_start_at: new Date(row.scheduled_start_at).toISOString(),
    scheduled_end_at: new Date(row.scheduled_end_at).toISOString(),
    duration_minutes: Number(row.duration_minutes),
    status: String(row.status),
    status_label: STATUS_LABELS[String(row.status)] ?? String(row.status),
    booking_channel: String(row.booking_channel),
    channel_label: CHANNEL_LABELS[String(row.booking_channel)] ?? String(row.booking_channel),
    appointment_type: String(row.appointment_type),
    lead_time_days: Number(row.lead_time_days),
    previous_no_shows: Number(row.previous_no_shows),
    previous_cancellations: Number(row.previous_cancellations),
    previous_visits: Number(row.previous_visits),
    historical_attendance_rate:
      attendance === null || attendance === undefined ? null : Number(attendance),
    reminder_sent: Boolean(row.reminder_sent),
    confirmation_status: String(row.confirmation_status),
    is_new_patient: Boolean(row.is_new_patient),
  };
}

const BASE_SELECT = `
  SELECT a.*, b.name_ru AS branch_name, d.display_name_ru AS doctor_name
  FROM appointments a
  JOIN branches b ON b.branch_id = a.branch_id
  JOIN doctors d ON d.doctor_id = a.doctor_id`;

export async function listAppointments(
  filters: Filters,
  query: AppointmentQuery,
  ctxIn?: ClinicContext,
): Promise<AppointmentsResponse> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();

  const params: unknown[] = [new Date(filters.fromMs).toISOString(), new Date(filters.toMs).toISOString()];
  const where: string[] = [`a.scheduled_start_at >= $1`, `a.scheduled_start_at < $2`];

  if (filters.branch) {
    params.push(filters.branch);
    where.push(`a.branch_id = $${params.length}`);
  }
  if (filters.specialty) {
    params.push(filters.specialty);
    where.push(`a.specialty = $${params.length}`);
  }
  if (query.status !== 'all') {
    params.push(query.status);
    where.push(`a.status = $${params.length}`);
  }
  if (query.scope === 'upcoming') {
    params.push(new Date(ctx.demoNowMs).toISOString());
    where.push(`a.scheduled_start_at >= $${params.length}`);
  } else if (query.scope === 'history') {
    params.push(new Date(ctx.demoNowMs).toISOString());
    where.push(`a.scheduled_start_at < $${params.length}`);
  }
  if (query.q && query.q.trim().length > 0) {
    params.push(`%${query.q.trim().toUpperCase()}%`);
    where.push(`(upper(a.appointment_id) LIKE $${params.length} OR upper(a.patient_ref) LIKE $${params.length})`);
  }

  const whereSql = where.join(' AND ');
  const needsRiskPass = query.risk !== 'all' || query.sort.startsWith('risk');

  const summaryRows = await db.query<Record<string, unknown>>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE a.status = 'scheduled')::int AS scheduled,
            count(*) FILTER (WHERE a.status = 'no_show')::int AS no_show,
            count(*) FILTER (WHERE a.status = 'attended')::int AS attended,
            count(*) FILTER (WHERE a.status = 'cancelled')::int AS cancelled
     FROM appointments a WHERE ${whereSql}`,
    params,
  );
  const summaryRow = summaryRows[0] ?? {};

  let items: AppointmentItem[] = [];
  let total = Number(summaryRow.total ?? 0);
  let highRisk = 0;

  if (needsRiskPass) {
    // Risk filtering/sorting requires scoring in application space. The scan is bounded to
    // keep the endpoint well inside the p95 ≤ 1 s budget of the demo stand.
    const rows = await db.query<Record<string, any>>(
      `${BASE_SELECT} WHERE ${whereSql}
       ORDER BY a.scheduled_start_at ${query.sort === 'start_desc' ? 'DESC' : 'ASC'}
       LIMIT 3000`,
      params,
    );
    const scored = rows.map((row) => {
      const base = mapRow(row);
      const risk = ctx.mlEnabled && base.status === 'scheduled' ? predictRisk(appointmentToRiskInput(row)) : null;
      return { ...base, risk } as AppointmentItem;
    });
    const filtered =
      query.risk === 'all' ? scored : scored.filter((item) => item.risk?.level === query.risk);
    highRisk = scored.filter((item) => item.risk?.level === 'high').length;
    const riskValue = (item: AppointmentItem): number => (item.risk ? item.risk.probability : -1);
    const sorted = [...filtered].sort((a, b) => {
      if (query.sort === 'risk_desc') return riskValue(b) - riskValue(a);
      if (query.sort === 'risk_asc') return riskValue(a) - riskValue(b);
      if (query.sort === 'start_desc') return Date.parse(b.scheduled_start_at) - Date.parse(a.scheduled_start_at);
      return Date.parse(a.scheduled_start_at) - Date.parse(b.scheduled_start_at);
    });
    total = filtered.length;
    const start = (query.page - 1) * query.pageSize;
    items = sorted.slice(start, start + query.pageSize);
  } else {
    const orderBy =
      query.sort === 'start_desc' || query.sort === 'risk_desc'
        ? 'a.scheduled_start_at DESC'
        : 'a.scheduled_start_at ASC';
    const offset = (query.page - 1) * query.pageSize;
    const rows = await db.query<Record<string, any>>(
      `${BASE_SELECT} WHERE ${whereSql} ORDER BY ${orderBy} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.pageSize, offset],
    );
    items = rows.map((row) => {
      const base = mapRow(row);
      const risk = ctx.mlEnabled && base.status === 'scheduled' ? predictRisk(appointmentToRiskInput(row)) : null;
      return { ...base, risk };
    });

    const highRiskRows = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM appointments a WHERE ${whereSql} AND a.status = 'scheduled'`,
      params,
    );
    highRisk = Number(highRiskRows[0]?.count ?? 0);
  }

  return {
    items,
    pagination: {
      page: query.page,
      page_size: query.pageSize,
      total,
      pages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
    summary: {
      total: Number(summaryRow.total ?? 0),
      scheduled: Number(summaryRow.scheduled ?? 0),
      no_show: Number(summaryRow.no_show ?? 0),
      attended: Number(summaryRow.attended ?? 0),
      cancelled: Number(summaryRow.cancelled ?? 0),
      high_risk: highRisk,
    },
    filters: {
      from: filters.from,
      to: filters.to,
      branch: filters.branch,
      specialty: filters.specialty,
      scope: query.scope,
      risk: query.risk,
      status: query.status,
    },
    ml_available: ctx.mlEnabled,
    warnings: filters.warnings,
  };
}

export async function getAppointmentDetail(appointmentId: string, ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const rows = await db.query<Record<string, any>>(
    `${BASE_SELECT} WHERE a.appointment_id = $1`,
    [appointmentId],
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  const base = mapRow(row);
  const risk = ctx.mlEnabled && base.status === 'scheduled' ? predictRisk(appointmentToRiskInput(row)) : null;

  const history = await db.query<Record<string, unknown>>(
    `SELECT count(*) FILTER (WHERE status = 'attended')::int AS attended,
            count(*) FILTER (WHERE status = 'no_show')::int AS no_shows,
            count(*) FILTER (WHERE status = 'cancelled')::int AS cancellations,
            max(scheduled_start_at) FILTER (WHERE status IN ('attended','no_show')) AS last_visit
     FROM appointments WHERE patient_ref = $1 AND scheduled_start_at < $2`,
    [base.patient_ref, base.scheduled_start_at],
  );

  const sameDay = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM appointments
     WHERE ${clinicDay('scheduled_start_at')} = $1
       AND branch_id = $2 AND status IN ('scheduled','attended','no_show')`,
    [base.scheduled_start_at.slice(0, 10), base.branch_id],
  );

  return {
    appointment: base,
    risk,
    patient_history: {
      attended: Number(history[0]?.attended ?? 0),
      no_shows: Number(history[0]?.no_shows ?? 0),
      cancellations: Number(history[0]?.cancellations ?? 0),
      last_visit: history[0]?.last_visit ? new Date(history[0].last_visit as string).toISOString() : null,
    },
    day_load: { branch_appointments: Number(sameDay[0]?.count ?? 0) },
    ml_available: ctx.mlEnabled,
  };
}
