import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { searchAll } from '@/core/search';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/search?q= — единый поиск для командной палитры (⌘K).
 *
 * Возвращает сгруппированные результаты с готовыми ссылками. Пустой `q` отдаёт «быстрый
 * переход» (экраны и действия), поэтому палитра полезна ещё до ввода символа.
 */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const filters = parseFilters(url.searchParams, ctx);
  return ok(await searchAll(url.searchParams.get('q') ?? '', filters, ctx));
});
