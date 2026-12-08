import { ok, requirePermission, resolveRole, route } from '@/lib/api';
import { listPatientRequests } from '@/core/patient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/patient-requests?status=pending — staff queue of patient cancel/reschedule requests. */
export const GET = route(async (request) => {
  requirePermission(resolveRole(request), 'view.recommendations');
  const url = new URL(request.url);
  return ok({ items: await listPatientRequests(url.searchParams.get('status')) });
});
