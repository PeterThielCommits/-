import { ApiError, ok, requirePermission, resolveRole, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { DecisionError, decideRecommendation } from '@/core/recommendations';
import { ACCEPT_REASONS, REJECTION_REASONS } from '@/core/config';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  action: z.enum(['accept', 'reject']),
  reason_code: z.string().min(1).max(64),
  reason: z.string().max(500).optional(),
});

/**
 * POST /api/v1/recommendations/{id}/decision
 * Human-in-the-loop: nothing changes in the database before this call succeeds.
 * Requires an explicit reason (audit completeness) and records actor role + timestamp.
 */
export const POST = route(async (request, context: { params: { id: string } }) => {
  const role = resolveRole(request);
  requirePermission(role, 'decide.recommendation');

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError('invalid_body', 'Требуется JSON с полями action и reason_code', 422);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(
      'invalid_body',
      'Укажите действие (accept/reject) и причину решения (reason_code).',
      422,
      parsed.error.flatten(),
    );
  }

  const validCodes = new Set<string>([...ACCEPT_REASONS, ...REJECTION_REASONS].map((item) => item.code));
  if (!validCodes.has(parsed.data.reason_code)) {
    throw new ApiError('invalid_reason', 'Неизвестный код причины решения', 422, {
      allowed: [...validCodes],
    });
  }

  try {
    const result = await decideRecommendation(
      context.params.id,
      { action: parsed.data.action, reason_code: parsed.data.reason_code, reason: parsed.data.reason, role },
      await getClinicContext(),
    );
    return ok({ ...result, role });
  } catch (error) {
    if (error instanceof DecisionError) {
      throw new ApiError(error.code, error.message, error.status, error.details);
    }
    throw error;
  }
});
