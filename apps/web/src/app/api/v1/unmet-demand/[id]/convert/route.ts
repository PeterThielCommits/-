import { ok, requirePermission, resolveRole, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { convertUnmetToWaitlist } from '@/core/unmet';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** POST /api/v1/unmet-demand/{id}/convert — moves an open request into the waitlist (FIFO kept). */
export const POST = route(async (request, context: { params: { id: string } }) => {
  const role = resolveRole(request);
  requirePermission(role, 'demand.manage');
  return ok(await convertUnmetToWaitlist(context.params.id, role, await getClinicContext()));
});
