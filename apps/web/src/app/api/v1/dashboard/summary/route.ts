import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { getDashboard } from '@/core/dashboard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/dashboard/summary?branch=&specialty=&from=&to=
 * All KPIs are aggregated in SQL for the requested filters (no hardcoded numbers).
 */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const filters = parseFilters(url.searchParams, ctx);
  const dashboard = await getDashboard(filters, ctx);
  return ok(dashboard);
});
