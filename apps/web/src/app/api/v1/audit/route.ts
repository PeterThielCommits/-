import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { listAudit } from '@/core/audit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/audit?limit=&action=&role= — immutable decision journal. */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const result = await listAudit(
    {
      limit: Number(url.searchParams.get('limit') ?? 100),
      action: url.searchParams.get('action'),
      role: url.searchParams.get('role'),
    },
    ctx,
  );
  return ok(result);
});
