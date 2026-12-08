import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { getRecommendationStats, listRecommendations } from '@/core/recommendations';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/recommendations?status=pending|accepted|rejected|expired|all */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const status = url.searchParams.get('status') ?? 'pending';
  const [items, stats] = await Promise.all([
    listRecommendations({ status, limit: 60 }, ctx),
    getRecommendationStats(ctx),
  ]);
  return ok({
    items,
    status,
    counts: { returned: items.length, ...stats.counts },
    stats,
  });
});
