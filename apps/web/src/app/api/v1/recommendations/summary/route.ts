import { ok, route } from '@/lib/api';
import { buildManagerSummary } from '@/core/summary';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/v1/recommendations/summary
 * Short manager brief for the current recommendation queue (deterministic, reproducible).
 */
export const POST = route(async () => ok(await buildManagerSummary()));
