import { ok, parseBody, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { confirmVisit } from '@/core/patient';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({ patient_ref: z.string().regex(/^PAT-\d{5}$/) });

/** POST /api/v1/patient/appointments/{id}/confirm — idempotent visit confirmation by the patient. */
export const POST = route(async (request, context: { params: { id: string } }) => {
  const body = await parseBody(request, bodySchema, 'Требуется JSON { patient_ref }');
  return ok(await confirmVisit(context.params.id, body.patient_ref, await getClinicContext()));
});
