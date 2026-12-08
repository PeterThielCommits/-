import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { getAssistantFeed } from '@/core/intel';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/intelligence/assistant?branch=&specialty= — deterministic management action feed. */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  return ok(await getAssistantFeed(parseFilters(url.searchParams, ctx), ctx));
});
