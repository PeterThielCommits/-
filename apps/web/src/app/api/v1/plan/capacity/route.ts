import { ApiError, ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { getShiftPlan } from '@/core/plan';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/plan/capacity?days=7&branch=&specialty=
 *
 * План смен: прогноз спроса в минутах против реальной мощности по дням и специальностям.
 * Отвечает на вопрос «где не хватит смен и сколько их добавить», не меняя расписание.
 */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const rawDays = url.searchParams.get('days');
  if (rawDays !== null && rawDays !== '7') {
    throw new ApiError('validation_error', 'Поддерживается только горизонт 7 дней.', 400, {
      field: 'days',
      allowed: [7],
    });
  }
  const ctx = await getClinicContext();
  const filters = parseFilters(url.searchParams, ctx);
  return ok(await getShiftPlan(filters, ctx));
});
