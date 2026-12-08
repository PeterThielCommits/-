import { ok, route } from '@/lib/api';
import { getDataQuality } from '@/core/quality';
import { getClinicContext } from '@/core/context';
import { cached } from '@/lib/cache';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/data-quality — live integrity checks against the running database.
 *
 * Ten SQL checks over ~23 000 rows take about a second, so the result is cached for at most
 * 3 seconds. Any mutation (decision, outreach, re-seed, ML toggle) invalidates the cache,
 * therefore a coordinator never sees a stale verdict after acting.
 */
export const GET = route(async () => {
  const ctx = await getClinicContext();
  const quality = await cached('data-quality:network', 2_000, () => getDataQuality(ctx));
  return ok(quality);
});
