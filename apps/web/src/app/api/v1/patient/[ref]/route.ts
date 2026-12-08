import { ApiError, ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { getPatientView } from '@/core/patient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/patient/{PAT-xxxxx} — the demo patient channel: visits, offers, waitlist. */
export const GET = route(async (_request, context: { params: { ref: string } }) => {
  const ref = decodeURIComponent(context.params.ref).toUpperCase();
  if (!/^PAT-\d{5}$/.test(ref)) throw new ApiError('invalid_patient', 'Код пациента в формате PAT-xxxxx', 422);
  return ok(await getPatientView(ref, await getClinicContext()));
});
