import { ApiError, ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseAppointmentQuery, parseFilters, QueryValidationError } from '@/core/filters';
import { listAppointments } from '@/core/appointments';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/appointments?branch=&specialty=&from=&to=&status=&risk=&q=&page=&pageSize=&sort=&scope=
 * Server-side pagination is mandatory — the endpoint never returns the whole dataset.
 */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const filters = parseFilters(url.searchParams, ctx);
  let query;
  try {
    query = parseAppointmentQuery(url.searchParams);
  } catch (error) {
    if (error instanceof QueryValidationError) {
      throw new ApiError('validation_error', error.message, 400, error.details);
    }
    throw error;
  }
  const result = await listAppointments(filters, query, ctx);
  return ok(result);
});
