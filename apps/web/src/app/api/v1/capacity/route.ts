import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { getCapacity } from '@/core/capacity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/capacity?branch=&specialty= — utilisation of doctors and rooms + free windows. */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const filters = parseFilters(url.searchParams, ctx);
  const capacity = await getCapacity(filters, ctx);
  return ok(capacity);
});
