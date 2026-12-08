import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { getWeeklyReport } from '@/core/report';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/report/weekly?branch=&specialty= — операционный отчёт недели для руководителя.
 *
 * Один запрос отдаёт всё, что нужно для одностраничного документа: поток за 7 дней, риск,
 * прогноз спроса, решения по рекомендациям, качество данных и паспорт модели. Текст «главное
 * за неделю» — детерминированный суммаризатор (без внешних LLM).
 */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const filters = parseFilters(url.searchParams, ctx);
  return ok(await getWeeklyReport(filters, ctx));
});
