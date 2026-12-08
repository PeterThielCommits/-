import { ApiError, ok, requirePermission, resolveRole, route } from '@/lib/api';
import { setMlEnabled } from '@/core/context';
import { writeAuditEvent } from '@/core/audit';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({ enabled: z.boolean() });

/**
 * POST /api/v1/admin/ml — flips the ML availability flag (demo of graceful degradation, AT-10).
 * When disabled, the UI must show «Прогноз недоступен» and never a fabricated probability.
 */
export const POST = route(async (request) => {
  const role = resolveRole(request);
  requirePermission(role, 'admin.seed');
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError('invalid_body', 'Требуется JSON { enabled: boolean }', 422);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError('invalid_body', 'Некорректный флаг enabled', 422, parsed.error.flatten());
  }
  await setMlEnabled(parsed.data.enabled);
  await writeAuditEvent({
    action: 'ml_toggle',
    actorRole: role,
    entityType: 'system',
    entityId: 'ml_enabled',
    reasonCode: parsed.data.enabled ? 'ml_enabled' : 'ml_disabled',
    reason: parsed.data.enabled
      ? 'ML-модуль включён: прогноз неявок доступен.'
      : 'ML-модуль отключён для проверки отказоустойчивости интерфейса.',
    payload: { enabled: parsed.data.enabled },
  });
  return ok({ ml_enabled: parsed.data.enabled });
});
