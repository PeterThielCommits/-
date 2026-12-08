import { ok, parseBody, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { createPatientRequest } from '@/core/patient';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  patient_ref: z.string().regex(/^PAT-\d{5}$/),
  type: z.enum(['cancel', 'reschedule']),
  note: z.string().max(300).optional(),
});

/** POST /api/v1/patient/appointments/{id}/request — cancel/reschedule request (staff approve). */
export const POST = route(async (request, context: { params: { id: string } }) => {
  const body = await parseBody(request, bodySchema, 'Требуется JSON { patient_ref, type: cancel|reschedule }');
  return ok(await createPatientRequest(context.params.id, body.patient_ref, body.type, body.note, await getClinicContext()), 201);
});
