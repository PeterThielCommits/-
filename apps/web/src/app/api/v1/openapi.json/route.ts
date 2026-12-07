import { ok, route } from '@/lib/api';
import { buildOpenApiSpec } from '@/lib/openapi';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/openapi.json — machine-readable contract (same data as the /docs page). */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const base = `${url.protocol}//${url.host}`;
  return ok(buildOpenApiSpec(base));
});
