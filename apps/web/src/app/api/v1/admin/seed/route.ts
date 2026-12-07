import { ApiError, ok, requirePermission, resolveRole, route } from '@/lib/api';
import { ensureReady, getDb } from '@/lib/db';
import { buildDataset } from '@/data/generator';
import { seedDatabase } from '@/lib/db/seed';
import { SCHEMA_SQL } from '@/lib/db/schema.generated';
import { writeAuditEvent } from '@/core/audit';
import { getClinicContext } from '@/core/context';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/v1/admin/seed — deterministic, idempotent re-seed of the demo dataset (tech admin).
 * Used to restore a clean state after a demo and to prove AT-01 (one command, no duplicates).
 */
export const POST = route(async (request) => {
  const role = resolveRole(request);
  requirePermission(role, 'admin.seed');
  if (process.env.MEDFLOW_ALLOW_RESEED === 'false') {
    throw new ApiError('reseed_disabled', 'Перегенерация данных отключена конфигурацией окружения', 403);
  }

  await ensureReady();
  const db = await getDb();
  await db.exec(SCHEMA_SQL);
  const dataset = buildDataset();
  const result = await seedDatabase(db, dataset);
  await writeAuditEvent({
    action: 'seed',
    actorRole: role,
    entityType: 'dataset',
    entityId: dataset.meta.dataset_version,
    reasonCode: 'manual_reseed',
    reason: 'Демо-данные перегенерированы одним действием (идемпотентно, seed=42).',
    payload: { rows: result.rows, duration_ms: result.durationMs },
  });

  const ctx = await getClinicContext(true);
  return ok({
    seeded_at: result.seededAt,
    rows: result.rows,
    duration_ms: result.durationMs,
    dataset_version: ctx.datasetVersion,
    demo_now: ctx.demoNow,
  });
});
