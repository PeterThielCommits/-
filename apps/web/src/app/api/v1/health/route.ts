import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { artifactDiagnostics } from '@/core/model';
import { ensureReady, getDb } from '@/lib/db';
import { PLATFORM } from '@/core/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/health — liveness of the app, the database and the ML artifacts.
 * Returns 200 with `status: "ok" | "degraded"` so the UI can show a clear banner.
 */
export const GET = route(async () => {
  const started = Date.now();
  const bootstrap = await ensureReady();
  const db = await getDb();
  const ctx = await getClinicContext(true);
  const artifacts = artifactDiagnostics();

  const dbOk = await db
    .query<{ ok: number }>('SELECT 1::int AS ok')
    .then((rows) => Number(rows[0]?.ok ?? 0) === 1)
    .catch(() => false);

  const status = !dbOk ? 'down' : ctx.mlEnabled && artifacts.noshow_loaded ? 'ok' : 'degraded';

  return ok({
    status,
    service: PLATFORM.name,
    version: PLATFORM.version,
    api_version: PLATFORM.apiVersion,
    uptime_check_ms: Date.now() - started,
    database: {
      ok: dbOk,
      dialect: db.dialect,
      target: db.target,
      seeded_at: ctx.seededAt,
      bootstrap_ms: bootstrap.durationMs,
      rows: bootstrap.rows,
    },
    ml: {
      enabled: ctx.mlEnabled,
      noshow_artifact: artifacts.noshow_loaded,
      demand_artifact: artifacts.demand_loaded,
      noshow_error: artifacts.noshow_error,
      demand_error: artifacts.demand_error,
    },
    dataset: {
      version: ctx.datasetVersion,
      seed: ctx.seed,
      anchor_date: ctx.anchorDate,
      demo_now: ctx.demoNow,
      counts: ctx.counts,
    },
    checks: [
      { name: 'database', ok: dbOk, detail: db.target },
      { name: 'schema+seed', ok: Boolean(ctx.seededAt), detail: ctx.seededAt || 'not seeded' },
      { name: 'noshow_model', ok: artifacts.noshow_loaded, detail: artifacts.noshow_error ?? 'loaded' },
      { name: 'demand_model', ok: artifacts.demand_loaded, detail: artifacts.demand_error ?? 'loaded' },
    ],
  });
});
