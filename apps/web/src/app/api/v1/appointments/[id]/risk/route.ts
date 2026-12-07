import { ApiError, ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { ensureReady, getDb } from '@/lib/db';
import { appointmentToRiskInput, predictRisk } from '@/core/risk';
import { getNoshowArtifact } from '@/core/model';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/appointments/{id}/risk — probability, risk category, ≥2 explaining factors,
 * model version + training date + computation time.
 *
 * Graceful degradation (AT-10): if ML is disabled or the artifact is missing, the endpoint
 * returns 503 with `code: "model_unavailable"` and the UI shows «Прогноз недоступен»
 * instead of an invented number.
 */
export const GET = route(async (_request, context: { params: { id: string } }) => {
  const ctx = await getClinicContext();
  await ensureReady();
  const db = await getDb();

  // Graceful degradation: a 200 response with `available: false` lets the UI render the
  // "Прогноз недоступен" card instead of a generic error state. No number is invented.
  if (!ctx.mlEnabled || !getNoshowArtifact()) {
    return ok({
      appointment_id: context.params.id,
      available: false,
      reason: ctx.mlEnabled ? 'artifact_missing' : 'ml_disabled',
      message: ctx.mlEnabled
        ? 'Прогноз недоступен: артефакт модели не найден.'
        : 'Прогноз недоступен: ML-модуль отключён (демонстрационный режим деградации).',
      probability: null,
      level: null,
      factors: [],
      model_version: null,
      inference_ms: 0,
    });
  }

  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM appointments WHERE appointment_id = $1`,
    [context.params.id],
  );
  if (rows.length === 0) {
    throw new ApiError('not_found', `Запись ${context.params.id} не найдена`, 404);
  }

  const row = rows[0];
  if (String(row.status) !== 'scheduled') {
    throw new ApiError(
      'not_predictable',
      'Прогноз строится только для будущих записей: исход визита уже известен.',
      422,
      { status: row.status },
    );
  }

  const started = performance.now();
  const prediction = predictRisk(appointmentToRiskInput(row));
  const inferenceMs = Math.round((performance.now() - started) * 1000) / 1000;
  if (!prediction) {
    return ok({
      appointment_id: context.params.id,
      available: false,
      reason: 'inference_failed',
      message: 'Прогноз недоступен: модель не загружена.',
      probability: null,
      level: null,
      factors: [],
      model_version: null,
      inference_ms: inferenceMs,
    });
  }
  return ok({ appointment_id: context.params.id, available: true, ...prediction, inference_ms: inferenceMs });
});
