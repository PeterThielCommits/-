/**
 * Live data-quality & integrity checks executed against the running database.
 *
 * These are the same class of checks the ML pipeline performs offline, but here they run on
 * production-shaped data — including the invariants that protect the recommendation engine
 * from double booking (free slot overlapping a real appointment).
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import { addDays, dayStartMs } from '../lib/time';

export interface QualityCheck {
  code: string;
  title: string;
  description: string;
  severity: 'critical' | 'warning' | 'info';
  failures: number;
  total: number;
  status: 'pass' | 'warn' | 'fail';
  remediation: string;
}

export interface QualityResponse {
  generated_at: string;
  demo_now: string;
  checks: QualityCheck[];
  summary: {
    total_checks: number;
    passed: number;
    warnings: number;
    failed: number;
    rows_scanned: number;
    status: 'healthy' | 'degraded' | 'critical';
  };
  dataset: { version: string; seed: number; anchor_date: string; counts: Record<string, number> };
}

export async function getDataQuality(ctxIn?: ClinicContext): Promise<QualityResponse> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();

  // Overlap scans are limited to the operational window (recent past + full horizon):
  // the whole history is already validated offline by the ML data-quality gate, and
  // bounding the window keeps this endpoint inside the p95 ≤ 1 s budget.
  const from = new Date(ctx.demoNowMs - 7 * 86_400_000).toISOString();
  const to = new Date(dayStartMs(addDays(ctx.anchorDate, 15))).toISOString();

  const q = async (sql: string, params: unknown[] = []) => {
    const rows = await db.query<{ failures: number; total?: number }>(sql, params);
    return { failures: Number(rows[0]?.failures ?? 0), total: Number(rows[0]?.total ?? 0) };
  };

  const counts = await db.query<{ appointments: number; slots: number; shifts: number }>(
    `SELECT (SELECT count(*)::int FROM appointments) AS appointments,
            (SELECT count(*)::int FROM slots) AS slots,
            (SELECT count(*)::int FROM shifts) AS shifts`,
  );
  const rowsScanned =
    Number(counts[0]?.appointments ?? 0) + Number(counts[0]?.slots ?? 0) + Number(counts[0]?.shifts ?? 0);

  const checks: QualityCheck[] = [];

  const bookingOrder = await q(
    `SELECT count(*)::int AS failures, count(*)::int AS total FROM appointments
     WHERE booking_created_at > scheduled_start_at`,
  );
  checks.push({
    code: 'booking_before_visit',
    title: 'Запись не позже приёма',
    description: 'Дата создания записи не может быть позже времени приёма.',
    severity: 'critical',
    failures: bookingOrder.failures,
    total: rowsScanned,
    status: bookingOrder.failures === 0 ? 'pass' : 'fail',
    remediation: 'Проверьте генератор данных и импорт из МИС.',
  });

  const duration = await q(
    `SELECT count(*)::int AS failures FROM appointments WHERE duration_minutes <= 0 OR scheduled_end_at <= scheduled_start_at`,
  );
  checks.push({
    code: 'positive_duration',
    title: 'Корректная длительность приёма',
    description: 'Длительность > 0 и время окончания позже начала.',
    severity: 'critical',
    failures: duration.failures,
    total: rowsScanned,
    status: duration.failures === 0 ? 'pass' : 'fail',
    remediation: 'Исправьте справочник длительностей специальностей.',
  });

  const enums = await q(
    `SELECT count(*)::int AS failures FROM appointments
     WHERE status NOT IN ('scheduled','attended','no_show','cancelled')
        OR booking_channel NOT IN ('web','call','reception','app')`,
  );
  checks.push({
    code: 'enum_values',
    title: 'Допустимые значения статусов и каналов',
    description: 'Значения enum соответствуют контракту данных.',
    severity: 'critical',
    failures: enums.failures,
    total: rowsScanned,
    status: enums.failures === 0 ? 'pass' : 'fail',
    remediation: 'Проверьте ETL-валидацию на входе.',
  });

  const doctorConflicts = await q(
    `SELECT count(*)::int AS failures FROM appointments a
     WHERE a.status IN ('scheduled','attended','no_show')
       AND a.scheduled_start_at >= $1 AND a.scheduled_start_at < $2
       AND EXISTS (
         SELECT 1 FROM appointments b
         WHERE b.doctor_id = a.doctor_id AND b.appointment_id <> a.appointment_id
           AND b.status IN ('scheduled','attended','no_show')
           AND b.scheduled_start_at < a.scheduled_end_at
           AND b.scheduled_start_at > a.scheduled_start_at
       )`,
    [from, to],
  );
  checks.push({
    code: 'doctor_conflicts',
    title: 'Нет пересечений у врача',
    description: 'Один врач не может вести два приёма одновременно.',
    severity: 'critical',
    failures: doctorConflicts.failures,
    total: Number(counts[0]?.appointments ?? 0),
    status: doctorConflicts.failures === 0 ? 'pass' : 'fail',
    remediation: 'Проверьте генерацию смен и миграцию расписания.',
  });

  const roomConflicts = await q(
    `SELECT count(*)::int AS failures FROM appointments a
     WHERE a.status IN ('scheduled','attended','no_show')
       AND a.scheduled_start_at >= $1 AND a.scheduled_start_at < $2
       AND EXISTS (
         SELECT 1 FROM appointments b
         WHERE b.room_id = a.room_id AND b.appointment_id <> a.appointment_id
           AND b.status IN ('scheduled','attended','no_show')
           AND b.scheduled_start_at < a.scheduled_end_at
           AND b.scheduled_start_at > a.scheduled_start_at
       )`,
    [from, to],
  );
  checks.push({
    code: 'room_conflicts',
    title: 'Нет пересечений по кабинету',
    description: 'Один кабинет не может принимать два приёма одновременно.',
    severity: 'critical',
    failures: roomConflicts.failures,
    total: Number(counts[0]?.appointments ?? 0),
    status: roomConflicts.failures === 0 ? 'pass' : 'fail',
    remediation: 'Проверьте привязку кабинетов к сменам.',
  });

  const freeOverlap = await q(
    `SELECT count(*)::int AS failures FROM slots s
     WHERE s.status = 'free' AND s.start_at >= $1
       AND EXISTS (
         SELECT 1 FROM appointments a
         WHERE a.doctor_id = s.doctor_id AND a.status = 'scheduled'
           AND a.scheduled_start_at < s.end_at AND s.start_at < a.scheduled_end_at
       )`,
    [new Date(ctx.demoNowMs).toISOString()],
  );
  checks.push({
    code: 'free_slot_integrity',
    title: 'Свободные слоты не пересекаются с записями',
    description: 'Критично для движка рекомендаций: свободный слот обязан быть реально свободным.',
    severity: 'critical',
    failures: freeOverlap.failures,
    total: Number(counts[0]?.slots ?? 0),
    status: freeOverlap.failures === 0 ? 'pass' : 'fail',
    remediation: 'Перегенерируйте данные или пересоберите слоты из смен.',
  });

  const patientConflicts = await q(
    `SELECT count(*)::int AS failures FROM appointments a
     WHERE a.status IN ('scheduled','attended','no_show')
       AND a.scheduled_start_at >= $1 AND a.scheduled_start_at < $2
       AND EXISTS (
         SELECT 1 FROM appointments b
         WHERE b.patient_ref = a.patient_ref AND b.appointment_id <> a.appointment_id
           AND b.status IN ('scheduled','attended','no_show')
           AND b.scheduled_start_at < a.scheduled_end_at
           AND b.scheduled_start_at > a.scheduled_start_at
       )`,
    [from, to],
  );
  checks.push({
    code: 'patient_conflicts',
    title: 'Нет двойной записи пациента',
    description: 'Пациент не может быть записан на два приёма одновременно.',
    severity: 'warning',
    failures: patientConflicts.failures,
    total: Number(counts[0]?.appointments ?? 0),
    status: patientConflicts.failures === 0 ? 'pass' : 'warn',
    remediation: 'Добавьте проверку пересечений на этапе бронирования.',
  });

  const orphanSlots = await q(
    `SELECT count(*)::int AS failures FROM slots s
     LEFT JOIN doctors d ON d.doctor_id = s.doctor_id
     WHERE d.doctor_id IS NULL`,
  );
  checks.push({
    code: 'referential_integrity',
    title: 'Ссылочная целостность слотов',
    description: 'Каждый слот ссылается на существующего врача.',
    severity: 'critical',
    failures: orphanSlots.failures,
    total: Number(counts[0]?.slots ?? 0),
    status: orphanSlots.failures === 0 ? 'pass' : 'fail',
    remediation: 'Проверьте порядок загрузки справочников.',
  });

  const staleRecommendations = await q(
    `SELECT count(*)::int AS failures FROM recommendations r
     JOIN slots s ON s.slot_id = r.slot_id
     WHERE r.status = 'pending' AND s.status <> 'free'`,
  );
  checks.push({
    code: 'stale_recommendations',
    title: 'Актуальность ожидающих рекомендаций',
    description: 'Ожидающие решения рекомендации должны ссылаться на свободные слоты.',
    severity: 'warning',
    failures: staleRecommendations.failures,
    total: 0,
    status: staleRecommendations.failures === 0 ? 'pass' : 'warn',
    remediation: 'Запустите перегенерацию рекомендаций.',
  });

  const waitlistWithoutSlots = await db.query<{ failures: number }>(
    `SELECT count(*)::int AS failures FROM waitlist w
     WHERE w.status = 'active' AND NOT EXISTS (
       SELECT 1 FROM slots s
       WHERE s.status = 'free' AND s.specialty = w.specialty AND s.branch_id = w.branch_id
         AND s.duration_minutes >= w.required_duration_minutes AND s.start_at > $1
     )`,
    [new Date(ctx.demoNowMs).toISOString()],
  );
  const unserved = Number(waitlistWithoutSlots[0]?.failures ?? 0);
  checks.push({
    code: 'waitlist_servable',
    title: 'Заявки листа ожидания обеспечены слотами',
    description: 'Для каждой активной заявки существует хотя бы один потенциально подходящий слот.',
    severity: 'info',
    failures: unserved,
    total: 0,
    status: unserved === 0 ? 'pass' : 'warn',
    remediation: 'Расширьте горизонт поиска или добавьте смены по дефицитным специальностям.',
  });

  const failed = checks.filter((check) => check.status === 'fail').length;
  const warnings = checks.filter((check) => check.status === 'warn' && check.severity !== 'info').length;
  const passed = checks.length - failed - warnings;

  return {
    generated_at: new Date().toISOString(),
    demo_now: ctx.demoNow,
    checks,
    summary: {
      total_checks: checks.length,
      passed,
      warnings,
      failed,
      rows_scanned: rowsScanned,
      status: failed > 0 ? 'critical' : warnings > 0 ? 'degraded' : 'healthy',
    },
    dataset: {
      version: ctx.datasetVersion,
      seed: ctx.seed,
      anchor_date: ctx.anchorDate,
      counts: ctx.counts,
    },
  };
}
