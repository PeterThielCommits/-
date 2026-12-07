import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { getForecast } from '@/core/forecast';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/forecasts/demand?branch=&specialty= — 7-day forecast vs baseline + WAPE. */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const filters = parseFilters(url.searchParams, ctx);
  const groupParam = url.searchParams.get('group');
  const group = groupParam === 'specialty' || groupParam === 'branch' ? groupParam : undefined;
  const forecast = await getForecast(filters, ctx, group);
  return ok(forecast);
});
