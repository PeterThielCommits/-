import { ok, route, ApiError } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { simulateScenario, normalizeInput, type SimulationInput } from '@/core/simulate';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/v1/simulate — детерминированный «что если» по будущим 7 дням.
 *
 * Ничего не меняет в базе: симулятор только пересчитывает ожидаемые визиты теми же
 * коэффициентами модели, что и прогноз неявки. Тело (все поля опциональны):
 *   { reminders_pct: 0…100, overbooking_pct: 0…20, extra_shifts: 0…10,
 *     target: "high_risk" | "unconfirmed" }
 */
export const POST = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const filters = parseFilters(url.searchParams, ctx);

  let body: Partial<SimulationInput> = {};
  const raw = await request.text();
  if (raw.trim().length > 0) {
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ApiError('invalid_body', 'Тело запроса должно быть JSON-объектом.', 422);
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new ApiError('invalid_body', 'Ожидается JSON-объект с параметрами сценария.', 422);
    }
  }

  // Границы проверяем явно: молчаливое «обрезание» ввода скрыло бы ошибку интеграции.
  const numeric: Array<[keyof SimulationInput, number, number]> = [
    ['reminders_pct', 0, 100],
    ['overbooking_pct', 0, 20],
    ['extra_shifts', 0, 10],
  ];
  for (const [key, min, max] of numeric) {
    const value = (body as Record<string, unknown>)[key as string];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw new ApiError(
        'validation_error',
        `Параметр «${String(key)}» должен быть числом от ${min} до ${max}.`,
        400,
        { field: key, min, max },
      );
    }
  }
  if (body.target !== undefined && !['high_risk', 'unconfirmed'].includes(String(body.target))) {
    throw new ApiError('validation_error', 'Параметр «target» принимает значения high_risk или unconfirmed.', 400, {
      allowed: ['high_risk', 'unconfirmed'],
    });
  }

  const result = await simulateScenario(filters, normalizeInput(body), ctx);
  return ok(result);
});
