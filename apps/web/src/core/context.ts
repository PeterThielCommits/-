/**
 * Clinic context: the frozen "demo clock", dataset metadata and runtime flags.
 *
 * The demo runs against a versioned data snapshot. Every calculation takes `demoNow` from
 * here — never `Date.now()` — so KPIs, slot eligibility and forecasts stay internally
 * consistent and fully reproducible (and the UI can always show the exact data cutoff).
 */

import { PLATFORM } from './config';
import { ensureReady, getDb } from '../lib/db';

export interface ClinicContext {
  demoNow: string;
  demoNowMs: number;
  anchorDate: string;
  datasetVersion: string;
  seed: number;
  seededAt: string;
  forecastStart: string;
  forecastEnd: string;
  historyStart: string;
  mlEnabled: boolean;
  counts: Record<string, number>;
  dbTarget: string;
  dialect: string;
}

type ContextCache = { value: ClinicContext; loadedAt: number };
const globalCache = globalThis as unknown as { __medflowContext?: ContextCache };
const TTL_MS = 5_000;

export async function getClinicContext(force = false): Promise<ClinicContext> {
  const now = Date.now();
  if (!force && globalCache.__medflowContext && now - globalCache.__medflowContext.loadedAt < TTL_MS) {
    return globalCache.__medflowContext.value;
  }

  await ensureReady();
  const db = await getDb();
  const rows = await db.query<{ key: string; value: string }>(
    `SELECT key, value FROM system_meta WHERE key IN
      ('demo_now','anchor_date','dataset_version','seed','seeded_at','counts','ml_enabled','forecast_start','forecast_end','history_start')`,
  );
  const meta = new Map(rows.map((row) => [row.key, row.value]));
  const demoNow = meta.get('demo_now') ?? `${PLATFORM.anchorDate}T${PLATFORM.demoNowTime}:00+05:00`;

  const value: ClinicContext = {
    demoNow,
    demoNowMs: Date.parse(demoNow),
    anchorDate: meta.get('anchor_date') ?? PLATFORM.anchorDate,
    datasetVersion: meta.get('dataset_version') ?? PLATFORM.datasetVersion,
    seed: Number(meta.get('seed') ?? PLATFORM.seed),
    seededAt: meta.get('seeded_at') ?? '',
    forecastStart: meta.get('forecast_start') ?? PLATFORM.anchorDate,
    forecastEnd: meta.get('forecast_end') ?? PLATFORM.anchorDate,
    historyStart: meta.get('history_start') ?? PLATFORM.anchorDate,
    mlEnabled: (meta.get('ml_enabled') ?? 'true') !== 'false',
    counts: safeParse(meta.get('counts')),
    dbTarget: db.target,
    dialect: db.dialect,
  };

  globalCache.__medflowContext = { value, loadedAt: now };
  return value;
}

function safeParse(raw: string | undefined): Record<string, number> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, number>;
  } catch {
    return {};
  }
}

export async function setMlEnabled(enabled: boolean): Promise<void> {
  await ensureReady();
  const db = await getDb();
  await db.query(
    `INSERT INTO system_meta (key, value, updated_at) VALUES ('ml_enabled', $1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    [enabled ? 'true' : 'false', new Date().toISOString()],
  );
  globalCache.__medflowContext = undefined;
}
