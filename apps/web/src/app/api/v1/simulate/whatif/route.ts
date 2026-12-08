import { ApiError, ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import { loadWhatIfBaseline, runWhatIf, validateWhatIf, WHATIF_LIMITS } from '@/core/whatif';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/v1/simulate/whatif — capacity scenario BEFORE/AFTER. Read-only: nothing is stored.
 * Body (all optional): work_time_pct, appointments_pct, no_show_pct, recovery_pct,
 * resources_pct, price_per_visit. Out-of-range values are rejected, not clamped.
 */
export const POST = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const filters = parseFilters(url.searchParams, ctx);

  let body: Record<string, unknown> = {};
  const raw = await request.text();
  if (raw.trim().length > 0) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object');
      body = parsed as Record<string, unknown>;
    } catch {
      throw new ApiError('invalid_body', 'Тело запроса должно быть JSON-объектом.', 422);
    }
  }
  const { input, errors } = validateWhatIf(body);
  if (errors.length > 0) {
    throw new ApiError('invalid_scenario', 'Параметры сценария вне допустимых границ.', 400, { errors, limits: WHATIF_LIMITS });
  }
  const baseline = await loadWhatIfBaseline(filters, ctx);
  return ok({ ...runWhatIf(baseline, input), limits: WHATIF_LIMITS, filters: { branch: filters.branch, specialty: filters.specialty } });
});
