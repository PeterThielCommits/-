import { ok, parseBody, requirePermission, resolveRole, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { decidePatientRequest } from '@/core/patient';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({ action: z.enum(['approve', 'decline']), note: z.string().max(300).optional() });

/**
 * POST /api/v1/patient-requests/{id}/decision — staff apply or decline a patient request.
 * Approval cancels the visit, frees the slot and runs a targeted waitlist search — atomically.
 */
export const POST = route(async (request, context: { params: { id: string } }) => {
  const role = resolveRole(request);
  requirePermission(role, 'requests.decide');
  const body = await parseBody(request, bodySchema, 'Требуется JSON { action: approve|decline }');
  return ok(await decidePatientRequest(context.params.id, body.action, role, body.note, await getClinicContext()));
});
