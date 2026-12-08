import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { getAnomalies } from '@/core/intel';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/intelligence/anomalies?branch=&specialty= — robust z-score deviations, last 14 days. */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  return ok(await getAnomalies(parseFilters(url.searchParams, ctx), ctx));
});
