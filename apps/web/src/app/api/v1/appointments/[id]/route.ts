import { ApiError, ok, route } from '@/lib/api';
import { getAppointmentDetail } from '@/core/appointments';
import { getClinicContext } from '@/core/context';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/appointments/{id} — appointment card with patient history snapshot. */
export const GET = route(async (_request, context: { params: { id: string } }) => {
  const detail = await getAppointmentDetail(context.params.id, await getClinicContext());
  if (!detail) {
    throw new ApiError('not_found', `Запись ${context.params.id} не найдена`, 404);
  }
  return ok(detail);
});
