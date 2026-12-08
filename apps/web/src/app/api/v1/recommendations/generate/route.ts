import { ApiError, ok, requirePermission, resolveRole, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { expireStaleRecommendations, generateRecommendations } from '@/core/recommendations';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  branch: z.string().max(32).nullish(),
  specialty: z.string().max(32).nullish(),
  limit: z.coerce.number().int().min(1).max(40).optional(),
});

/**
 * POST /api/v1/recommendations/generate
 * Scans free slots + waitlist and creates proposals. Never mutates the schedule itself.
 */
export const POST = route(async (request) => {
  const role = resolveRole(request);
  requirePermission(role, 'view.recommendations');
  const ctx = await getClinicContext();

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const parsed = bodySchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new ApiError('invalid_body', 'Некорректные параметры генерации рекомендаций', 422, parsed.error.flatten());
  }

  const expired = await expireStaleRecommendations(ctx);
  const result = await generateRecommendations(
    {
      branch: parsed.data.branch ?? null,
      specialty: parsed.data.specialty ?? null,
      limit: parsed.data.limit ?? 12,
      role,
    },
    ctx,
  );

  return ok({ ...result, expired_before_generation: expired, role });
});
