import { ok, parseBody, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { answerOffer } from '@/core/patient';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({ patient_ref: z.string().regex(/^PAT-\d{5}$/), answer: z.enum(['accept', 'decline']) });

/** POST /api/v1/patient/offers/{recommendationId} — patient consent or refusal for a proposed slot. */
export const POST = route(async (request, context: { params: { id: string } }) => {
  const body = await parseBody(request, bodySchema, 'Требуется JSON { patient_ref, answer: accept|decline }');
  return ok(await answerOffer(context.params.id, body.patient_ref, body.answer, await getClinicContext()));
});
