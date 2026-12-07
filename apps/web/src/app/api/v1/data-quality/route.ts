import { ok, route } from '@/lib/api';
import { getDataQuality } from '@/core/quality';
import { getClinicContext } from '@/core/context';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/data-quality — live integrity checks against the running database. */
export const GET = route(async () => {
  const ctx = await getClinicContext();
  return ok(await getDataQuality(ctx));
});
