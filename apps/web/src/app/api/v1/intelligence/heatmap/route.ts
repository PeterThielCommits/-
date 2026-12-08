import { ApiError, ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { getHourlyHeatmap, type HeatmapMode } from '@/core/intel';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MODES: HeatmapMode[] = ['actual', 'planned', 'forecast'];

/** GET /api/v1/intelligence/heatmap?mode=actual|planned|forecast&branch=&specialty= */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const mode = (url.searchParams.get('mode') ?? 'planned') as HeatmapMode;
  if (!MODES.includes(mode)) {
    throw new ApiError('invalid_mode', 'mode должен быть actual, planned или forecast', 422, { allowed: MODES });
  }
  const ctx = await getClinicContext();
  return ok(await getHourlyHeatmap(parseFilters(url.searchParams, ctx), mode, ctx));
});
