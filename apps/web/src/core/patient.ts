/**
 * Smart Confirmation & Slot Recovery — the patient channel and its staff-side queue.
 *
 * The patient channel is an internal demo channel standing in for SMS/WhatsApp. Rules:
 *   • silence is never a cancellation: nothing happens until the patient answers;
 *   • a cancel/reschedule *request* changes nothing by itself — staff approve it;
 *   • approving a cancellation frees the slot and immediately runs a targeted search for a
 *     compatible waitlist candidate (a pending proposal, again decided by a human);
 *   • a high no-show probability never frees an occupied slot — only a confirmed
 *     cancellation does;
 *   • every step is one transaction with its audit event.
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import { SPECIALTY_LABELS } from './config';
import { auditNow, newId } from '../lib/ids';
import { invalidateCache } from '../lib/cache';
import { proposeForSlot } from './recommendations';

export class PatientError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public details?: unknown,
  ) {
    super(message);
  }
}

export interface PatientAppointment {
  appointment_id: string;
  branch_id: string;
  branch_name: string;
  specialty: string;
  specialty_name: string;
  doctor_name: string;
  room_id: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  status: string;
  confirmation_status: string;
  pending_request: { id: string; type: string; created_at: string } | null;
}

export interface PatientOffer {
  recommendation_id: string;
  entry_id: string;
  start_at: string;
  end_at: string;
  branch_name: string;
  specialty_name: string;
  doctor_name: string;
  patient_consent: string | null;
}

/** Everything the patient sees in the demo channel, by synthetic patient code. */
export async function getPatientView(patientRef: string, ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const exists = await db.query(`SELECT 1 FROM patients WHERE patient_ref = $1`, [patientRef]);
  if (exists.length === 0) throw new PatientError('unknown_patient', 'Пациент с таким кодом не найден.', 404);

  const [appointments, offers, waitlist] = await Promise.all([
    db.query<Record<string, any>>(
      `SELECT a.*, b.name_ru AS branch_name, d.display_name_ru AS doctor_name,
              pr.id AS req_id, pr.request_type AS req_type, pr.created_at AS req_created_at
       FROM appointments a
       JOIN branches b ON b.branch_id = a.branch_id
       JOIN doctors d ON d.doctor_id = a.doctor_id
       LEFT JOIN patient_requests pr ON pr.appointment_id = a.appointment_id AND pr.status = 'pending'
       WHERE a.patient_ref = $1 AND a.scheduled_start_at > $2
       ORDER BY a.scheduled_start_at`,
      [patientRef, ctx.demoNow],
    ),
    db.query<Record<string, any>>(
      `SELECT r.id, r.waitlist_entry_id, r.patient_consent, s.start_at, s.end_at, s.specialty,
              b.name_ru AS branch_name, d.display_name_ru AS doctor_name
       FROM recommendations r
       JOIN waitlist w ON w.entry_id = r.waitlist_entry_id
       JOIN slots s ON s.slot_id = r.slot_id
       JOIN branches b ON b.branch_id = s.branch_id
       JOIN doctors d ON d.doctor_id = s.doctor_id
       WHERE w.patient_ref = $1 AND r.status = 'pending'
       ORDER BY s.start_at`,
      [patientRef],
    ),
    db.query<Record<string, any>>(
      `SELECT entry_id, specialty, branch_id, status, created_at FROM waitlist
       WHERE patient_ref = $1 AND status IN ('active','offered') ORDER BY created_at`,
      [patientRef],
    ),
  ]);

  return {
    patient_ref: patientRef,
    appointments: appointments.map(
      (row): PatientAppointment => ({
        appointment_id: String(row.appointment_id),
        branch_id: String(row.branch_id),
        branch_name: String(row.branch_name),
        specialty: String(row.specialty),
        specialty_name: SPECIALTY_LABELS[String(row.specialty)]?.ru ?? String(row.specialty),
        doctor_name: String(row.doctor_name),
        room_id: String(row.room_id),
        start_at: new Date(row.scheduled_start_at).toISOString(),
        end_at: new Date(row.scheduled_end_at).toISOString(),
        duration_minutes: Number(row.duration_minutes),
        status: String(row.status),
        confirmation_status: String(row.confirmation_status),
        pending_request: row.req_id
          ? { id: String(row.req_id), type: String(row.req_type), created_at: new Date(row.req_created_at).toISOString() }
          : null,
      }),
    ),
    offers: offers.map(
      (row): PatientOffer => ({
        recommendation_id: String(row.id),
        entry_id: String(row.waitlist_entry_id),
        start_at: new Date(row.start_at).toISOString(),
        end_at: new Date(row.end_at).toISOString(),
        branch_name: String(row.branch_name),
        specialty_name: SPECIALTY_LABELS[String(row.specialty)]?.ru ?? String(row.specialty),
        doctor_name: String(row.doctor_name),
        patient_consent: row.patient_consent ?? null,
      }),
    ),
    waitlist: waitlist.map((row) => ({
      entry_id: String(row.entry_id),
      specialty: String(row.specialty),
      specialty_name: SPECIALTY_LABELS[String(row.specialty)]?.ru ?? String(row.specialty),
      branch_id: String(row.branch_id),
      status: String(row.status),
      created_at: new Date(row.created_at).toISOString(),
    })),
    rules: [
      'Молчание не означает отмену: запись сохраняется, пока вы явно не попросите её отменить.',
      'Отмена и перенос вступают в силу после подтверждения сотрудником клиники.',
      'Новое время назначается только с вашего согласия.',
    ],
  };
}

/** Demo helper: a few patients with upcoming visits, so the channel can be shown quickly. */
export async function samplePatients(ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const rows = await db.query<{ patient_ref: string; next_at: Date | string; upcoming: number }>(
    `SELECT patient_ref, min(scheduled_start_at) AS next_at, count(*)::int AS upcoming
     FROM appointments
     WHERE status = 'scheduled' AND scheduled_start_at >= $1
     GROUP BY patient_ref ORDER BY min(scheduled_start_at), patient_ref LIMIT 6`,
    [new Date(ctx.demoNowMs + 3 * 3_600_000).toISOString()],
  );
  const offered = await db.query<{ patient_ref: string }>(
    `SELECT DISTINCT w.patient_ref FROM recommendations r JOIN waitlist w ON w.entry_id = r.waitlist_entry_id
     WHERE r.status = 'pending' ORDER BY w.patient_ref LIMIT 4`,
  );
  return {
    with_appointments: rows.map((row) => ({ patient_ref: row.patient_ref, next_at: new Date(row.next_at).toISOString(), upcoming: Number(row.upcoming) })),
    with_offers: offered.map((row) => row.patient_ref),
  };
}

async function loadOwnedAppointment(appointmentId: string, patientRef: string, ctx: ClinicContext) {
  const db = await getDb();
  const rows = await db.query<Record<string, any>>(`SELECT * FROM appointments WHERE appointment_id = $1`, [appointmentId]);
  const appointment = rows[0];
  // Same answer for "missing" and "someone else's": the channel must not leak existence.
  if (!appointment || appointment.patient_ref !== patientRef) {
    throw new PatientError('not_found', 'Запись не найдена.', 404);
  }
  if (appointment.status !== 'scheduled') {
    throw new PatientError('not_active', `Запись уже в статусе «${appointment.status}».`, 409);
  }
  if (new Date(appointment.scheduled_start_at).getTime() <= ctx.demoNowMs) {
    throw new PatientError('in_past', 'Время приёма уже наступило — изменение недоступно.', 409);
  }
  return appointment;
}

/** Patient confirms the visit. Idempotent: a repeated tap returns `already_confirmed`. */
export async function confirmVisit(appointmentId: string, patientRef: string, ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  await loadOwnedAppointment(appointmentId, patientRef, ctx);
  const changed = await db.transaction(async (tx) => {
    const rows = await tx.query<{ appointment_id: string }>(
      `UPDATE appointments SET confirmation_status = 'confirmed'
       WHERE appointment_id = $1 AND status = 'scheduled' AND confirmation_status <> 'confirmed'
       RETURNING appointment_id`,
      [appointmentId],
    );
    if (rows.length === 0) return false;
    await tx.query(
      `INSERT INTO audit_events (id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
       VALUES ($1,'appointment',$2,'patient','patient_confirm','confirmed','Пациент подтвердил визит в пациентском канале',$3::jsonb,$4)`,
      [newId('AUD'), appointmentId, JSON.stringify({ patient_ref: patientRef, channel: 'patient_portal' }), auditNow()],
    );
    return true;
  });
  if (changed) invalidateCache();
  return {
    appointment_id: appointmentId,
    confirmation_status: 'confirmed',
    already_confirmed: !changed,
    message: changed ? 'Спасибо! Визит подтверждён.' : 'Визит уже был подтверждён ранее — повторное подтверждение не требуется.',
  };
}

/** Patient asks to cancel or reschedule. The schedule does not change until staff approve. */
export async function createPatientRequest(
  appointmentId: string,
  patientRef: string,
  type: 'cancel' | 'reschedule',
  note: string | undefined,
  ctxIn?: ClinicContext,
) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  await loadOwnedAppointment(appointmentId, patientRef, ctx);
  const id = newId('PRQ');
  try {
    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO patient_requests (id, appointment_id, patient_ref, request_type, status, note, created_at)
         VALUES ($1,$2,$3,$4,'pending',$5,$6)`,
        [id, appointmentId, patientRef, type, note ?? null, ctx.demoNow],
      );
      await tx.query(
        `INSERT INTO audit_events (id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
         VALUES ($1,'patient_request',$2,'patient',$3,$4,$5,$6::jsonb,$7)`,
        [
          newId('AUD'),
          id,
          type === 'cancel' ? 'patient_cancel_request' : 'patient_reschedule_request',
          type,
          type === 'cancel' ? 'Пациент запросил отмену записи' : 'Пациент запросил перенос записи',
          JSON.stringify({ appointment_id: appointmentId, patient_ref: patientRef, note: note ?? null }),
          auditNow(),
        ],
      );
    });
  } catch (error) {
    if (/uq_patient_request_pending|duplicate key/i.test(String((error as Error).message))) {
      throw new PatientError('duplicate_request', 'По этой записи уже есть необработанный запрос.', 409);
    }
    throw error;
  }
  invalidateCache();
  return {
    id,
    status: 'pending',
    message:
      type === 'cancel'
        ? 'Запрос на отмену отправлен. Запись сохраняется, пока сотрудник клиники не подтвердит отмену.'
        : 'Запрос на перенос отправлен. Текущая запись сохраняется, пока мы не согласуем с вами новое время.',
  };
}

/** Patient answers a slot offer. Accepting records consent only; staff still confirm. */
export async function answerOffer(recommendationId: string, patientRef: string, answer: 'accept' | 'decline', ctxIn?: ClinicContext) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const rows = await db.query<Record<string, any>>(
    `SELECT r.id, r.status, r.patient_consent, r.slot_id, r.waitlist_entry_id, w.patient_ref
     FROM recommendations r JOIN waitlist w ON w.entry_id = r.waitlist_entry_id WHERE r.id = $1`,
    [recommendationId],
  );
  const offer = rows[0];
  if (!offer || offer.patient_ref !== patientRef) throw new PatientError('not_found', 'Предложение не найдено.', 404);
  if (offer.status !== 'pending') {
    throw new PatientError('offer_closed', `Предложение уже неактуально (статус «${offer.status}»).`, 409);
  }

  await db.transaction(async (tx) => {
    if (answer === 'accept') {
      const updated = await tx.query(
        `UPDATE recommendations SET patient_consent = 'accepted', patient_consent_at = $2
         WHERE id = $1 AND status = 'pending' RETURNING id`,
        [recommendationId, ctx.demoNow],
      );
      if (updated.length === 0) throw new PatientError('offer_closed', 'Предложение уже неактуально.', 409);
    } else {
      // Refusal closes the proposal; the patient stays on the waitlist for other times.
      const updated = await tx.query(
        `UPDATE recommendations SET patient_consent = 'declined', patient_consent_at = $2, status = 'rejected', decided_at = $2
         WHERE id = $1 AND status = 'pending' RETURNING id`,
        [recommendationId, ctx.demoNow],
      );
      if (updated.length === 0) throw new PatientError('offer_closed', 'Предложение уже неактуально.', 409);
      await tx.query(`UPDATE waitlist SET status = 'active' WHERE entry_id = $1 AND status = 'offered'`, [offer.waitlist_entry_id]);
    }
    await tx.query(
      `INSERT INTO audit_events (id, recommendation_id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
       VALUES ($1,$2,'recommendation',$2,'patient',$3,$4,$5,$6::jsonb,$7)`,
      [
        newId('AUD'),
        recommendationId,
        answer === 'accept' ? 'patient_consent' : 'patient_decline',
        answer === 'accept' ? 'patient_accepted' : 'patient_refused',
        answer === 'accept' ? 'Пациент согласился на предложенное время (ожидает подтверждения сотрудником)' : 'Пациент отказался от предложенного времени',
        JSON.stringify({ slot_id: offer.slot_id, entry_id: offer.waitlist_entry_id }),
        auditNow(),
      ],
    );
  });
  invalidateCache();
  return {
    recommendation_id: recommendationId,
    patient_consent: answer === 'accept' ? 'accepted' : 'declined',
    message:
      answer === 'accept'
        ? 'Согласие получено. Сотрудник клиники подтвердит запись — вы получите уведомление.'
        : 'Вы отказались от этого времени. Заявка в листе ожидания сохраняется.',
  };
}

/* ---------------------------------------------------------------- staff side ------ */

export async function listPatientRequests(status: string | null) {
  await ensureReady();
  const db = await getDb();
  const rows = await db.query<Record<string, any>>(
    `SELECT pr.*, a.scheduled_start_at, a.scheduled_end_at, a.specialty, a.branch_id, a.duration_minutes,
            a.status AS appointment_status, a.slot_id, b.name_ru AS branch_name, d.display_name_ru AS doctor_name
     FROM patient_requests pr
     JOIN appointments a ON a.appointment_id = pr.appointment_id
     JOIN branches b ON b.branch_id = a.branch_id
     JOIN doctors d ON d.doctor_id = a.doctor_id
     WHERE ($1::text IS NULL OR pr.status = $1)
     ORDER BY CASE pr.status WHEN 'pending' THEN 0 ELSE 1 END, pr.created_at DESC
     LIMIT 100`,
    [status && status !== 'all' ? status : null],
  );
  return rows.map((row) => {
    return {
      id: String(row.id),
      appointment_id: String(row.appointment_id),
      patient_ref: String(row.patient_ref),
      request_type: String(row.request_type),
      status: String(row.status),
      note: row.note ? String(row.note) : null,
      created_at: new Date(row.created_at).toISOString(),
      decided_at: row.decided_at ? new Date(row.decided_at).toISOString() : null,
      decided_by: row.decided_by ? String(row.decided_by) : null,
      outcome: row.outcome ?? null,
      appointment: {
        start_at: new Date(row.scheduled_start_at).toISOString(),
        end_at: new Date(row.scheduled_end_at).toISOString(),
        specialty_name: SPECIALTY_LABELS[String(row.specialty)]?.ru ?? String(row.specialty),
        branch_name: String(row.branch_name),
        doctor_name: String(row.doctor_name),
        duration_minutes: Number(row.duration_minutes),
        status: String(row.appointment_status),
        slot_id: row.slot_id ? String(row.slot_id) : null,
      },
    };
  });
}

/**
 * Staff decision on a patient request.
 * approve cancel      → appointment cancelled, slot freed, targeted candidate search;
 * approve reschedule  → same, plus the patient joins the waitlist (FIFO from request time);
 * decline             → nothing changes in the schedule.
 */
export async function decidePatientRequest(
  requestId: string,
  action: 'approve' | 'decline',
  role: string,
  note: string | undefined,
  ctxIn?: ClinicContext,
) {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();
  const rows = await db.query<Record<string, any>>(
    `SELECT pr.*, a.status AS appointment_status, a.slot_id, a.scheduled_start_at, a.specialty, a.branch_id,
            a.duration_minutes, a.patient_ref AS appt_patient
     FROM patient_requests pr JOIN appointments a ON a.appointment_id = pr.appointment_id
     WHERE pr.id = $1`,
    [requestId],
  );
  const request = rows[0];
  if (!request) throw new PatientError('not_found', 'Запрос не найден.', 404);
  if (request.status !== 'pending') {
    throw new PatientError('already_decided', `Запрос уже обработан (статус «${request.status}»).`, 409);
  }

  const nowIso = ctx.demoNow;
  if (action === 'decline') {
    await db.transaction(async (tx) => {
      const claimed = await tx.query(
        `UPDATE patient_requests SET status = 'declined', decided_at = $2, decided_by = $3, outcome = $4::jsonb
         WHERE id = $1 AND status = 'pending' RETURNING id`,
        [requestId, nowIso, role, JSON.stringify({ note: note ?? null })],
      );
      if (claimed.length === 0) throw new PatientError('already_decided', 'Запрос уже обработан.', 409);
      await tx.query(
        `INSERT INTO audit_events (id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
         VALUES ($1,'patient_request',$2,$3,'patient_request_decline','declined',$4,$5::jsonb,$6)`,
        [newId('AUD'), requestId, role, note || 'Запрос пациента отклонён сотрудником', JSON.stringify({ appointment_id: request.appointment_id }), auditNow()],
      );
    });
    invalidateCache();
    return { id: requestId, status: 'declined', recovery: null, waitlist_entry_id: null, message: 'Запрос отклонён. Запись осталась без изменений.' };
  }

  if (request.appointment_status !== 'scheduled') {
    throw new PatientError('not_active', `Запись уже в статусе «${request.appointment_status}» — применить запрос нельзя.`, 409);
  }
  if (new Date(request.scheduled_start_at).getTime() <= ctx.demoNowMs) {
    throw new PatientError('in_past', 'Время приёма уже наступило — отмена через канал недоступна.', 409);
  }

  const outcome = await db.transaction(async (tx) => {
    const claimed = await tx.query(
      `UPDATE patient_requests SET status = 'approved', decided_at = $2, decided_by = $3
       WHERE id = $1 AND status = 'pending' RETURNING id`,
      [requestId, nowIso, role],
    );
    if (claimed.length === 0) throw new PatientError('already_decided', 'Запрос уже обработан.', 409);
    const cancelled = await tx.query(
      `UPDATE appointments SET status = 'cancelled', outcome_recorded_at = $2
       WHERE appointment_id = $1 AND status = 'scheduled' RETURNING appointment_id`,
      [request.appointment_id, nowIso],
    );
    if (cancelled.length === 0) throw new PatientError('not_active', 'Запись уже изменена другим действием.', 409);

    // Free the slot (only if it is still held by this appointment).
    let slotFreed: string | null = null;
    if (request.slot_id) {
      const freed = await tx.query<{ slot_id: string }>(
        `UPDATE slots SET status = 'free', appointment_id = NULL
         WHERE slot_id = $1 AND status = 'booked' AND appointment_id = $2 RETURNING slot_id`,
        [request.slot_id, request.appointment_id],
      );
      slotFreed = freed[0]?.slot_id ?? null;
      // Proposals that targeted this slot while it was booked are impossible now; any stale
      // pending ones would be re-validated at decision time anyway.
    }

    let waitlistEntryId: string | null = null;
    if (request.request_type === 'reschedule') {
      const existing = await tx.query<{ entry_id: string }>(
        `SELECT entry_id FROM waitlist WHERE patient_ref = $1 AND specialty = $2 AND branch_id = $3 AND status IN ('active','offered') LIMIT 1`,
        [request.patient_ref, request.specialty, request.branch_id],
      );
      if (existing.length > 0) {
        waitlistEntryId = existing[0].entry_id;
      } else {
        waitlistEntryId = newId('WL');
        await tx.query(
          `INSERT INTO waitlist (entry_id, patient_ref, branch_id, specialty, required_duration_minutes, created_at,
                                 preferred_window, urgency, status, source, note)
           VALUES ($1,$2,$3,$4,$5,$6,'any','low','active','reschedule',$7)`,
          [
            waitlistEntryId,
            request.patient_ref,
            request.branch_id,
            request.specialty,
            Number(request.duration_minutes),
            new Date(request.created_at).toISOString(),
            `Перенос записи ${request.appointment_id}`,
          ],
        );
      }
    }

    // Slot recovery: targeted, human-approved proposal for the freed slot.
    const recovery = slotFreed ? await proposeForSlot(tx, slotFreed, ctx, role, String(request.patient_ref)) : null;

    await tx.query(
      `UPDATE patient_requests SET outcome = $2::jsonb WHERE id = $1`,
      [requestId, JSON.stringify({ slot_freed: slotFreed, waitlist_entry_id: waitlistEntryId, recovery })],
    );
    await tx.query(
      `INSERT INTO audit_events (id, entity_type, entity_id, actor_role, action, reason_code, reason, payload, created_at)
       VALUES ($1,'appointment',$2,$3,'patient_request_approve',$4,$5,$6::jsonb,$7)`,
      [
        newId('AUD'),
        request.appointment_id,
        role,
        request.request_type === 'cancel' ? 'patient_cancelled' : 'patient_rescheduled',
        request.request_type === 'cancel'
          ? 'Подтверждена отмена по запросу пациента; слот освобождён'
          : 'Подтверждён перенос по запросу пациента; пациент добавлен в лист ожидания',
        JSON.stringify({ request_id: requestId, slot_freed: slotFreed, waitlist_entry_id: waitlistEntryId, recovery }),
        auditNow(),
      ],
    );
    return { slotFreed, waitlistEntryId, recovery };
  });
  invalidateCache();

  const recoveryText = outcome.recovery?.recommendation_id
    ? ` Для освободившегося слота найден кандидат из листа ожидания — предложение ${outcome.recovery.recommendation_id} ждёт решения.`
    : outcome.slotFreed
      ? ` ${outcome.recovery?.reason ?? ''}`
      : '';
  return {
    id: requestId,
    status: 'approved',
    slot_freed: outcome.slotFreed,
    waitlist_entry_id: outcome.waitlistEntryId,
    recovery: outcome.recovery,
    message: `Запрос применён: запись отменена${outcome.slotFreed ? `, слот ${outcome.slotFreed} освобождён` : ''}.${recoveryText}`,
  };
}
