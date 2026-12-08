import { ok, requirePermission, resolveRole, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { withdrawUnmet } from '@/core/unmet';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** POST /api/v1/unmet-demand/{id}/withdraw — the patient withdrew the request. */
export const POST = route(async (request, context: { params: { id: string } }) => {
  const role = resolveRole(request);
  requirePermission(role, 'demand.manage');
  return ok(await withdrawUnmet(context.params.id, role, await getClinicContext()));
});
