import { ok, parseBody, requirePermission, resolveRole, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { getUnmetOverview, registerUnmet, UNMET_REASONS } from '@/core/unmet';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/unmet-demand?branch=&specialty=&status= — registered unmet demand vs free capacity. */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  return ok(
    await getUnmetOverview(
      {
        branch: url.searchParams.get('branch') || null,
        specialty: url.searchParams.get('specialty') || null,
        status: url.searchParams.get('status'),
      },
      ctx,
    ),
  );
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате YYYY-MM-DD');
const bodySchema = z.object({
  patient_ref: z.string().regex(/^PAT-\d{5}$/, 'Синтетический код пациента PAT-xxxxx'),
  specialty: z.string().min(2).max(40),
  branch_id: z.string().min(2).max(40).nullable(),
  preferred_period: z.enum(['morning', 'afternoon', 'any']),
  preferred_from: day,
  preferred_to: day,
  required_duration_minutes: z.number().int().min(10).max(120),
  reason_code: z.enum(UNMET_REASONS.map((reason) => reason.code) as [string, ...string[]]),
  accepts_alternative: z.boolean(),
  channel: z.enum(['call', 'web', 'reception', 'app']).optional(),
});

/** POST /api/v1/unmet-demand — registers a request with de-duplication and feasibility check. */
export const POST = route(async (request) => {
  const role = resolveRole(request);
  requirePermission(role, 'demand.manage');
  const body = await parseBody(request, bodySchema, 'Проверьте поля обращения: пациент, специальность, период, длительность, причина.');
  const item = await registerUnmet(body as Parameters<typeof registerUnmet>[0], role, await getClinicContext());
  return ok(item, 201);
});
