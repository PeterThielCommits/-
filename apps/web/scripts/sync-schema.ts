/**
 * Build-time sync:
 *   1. database/migrations/001_init.sql  →  src/lib/db/schema.generated.ts   (embedded schema)
 *   2. services/ml/artifacts/*.json      →  src/data/artifacts.generated.ts  (model artifacts)
 *
 * Keeping both artefacts generated (not hand-copied) removes drift between the canonical
 * SQL/ML outputs and what the Next.js bundle actually ships.
 *
 * Usage: `npm run sync:artifacts` (also runs automatically before dev/build/test).
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const webRoot = path.resolve(here, '..');
const repoRoot = path.resolve(webRoot, '..', '..');

function toTsLiteral(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/* ------------------------------------ schema -------------------------------------- */
// Every migration is idempotent (IF NOT EXISTS), so the bundle runs them all, in order,
// on every bootstrap — databases created by an older build are upgraded in place.
const migrationsDir = path.join(repoRoot, 'database', 'migrations');
if (!existsSync(path.join(migrationsDir, '001_init.sql'))) {
  throw new Error(`Schema file not found: ${migrationsDir}/001_init.sql`);
}
const migrationFiles = readdirSync(migrationsDir)
  .filter((name) => /^\d{3}_.+\.sql$/.test(name))
  .sort();
const schemaSql = migrationFiles
  .map((name) => `-- >>> ${name}\n${readFileSync(path.join(migrationsDir, name), 'utf8')}`)
  .join('\n');
const schemaModule = `// AUTO-GENERATED from database/migrations/*.sql (${migrationFiles.join(', ')}) — do not edit by hand.
// Regenerate with: npm run sync:artifacts
export const SCHEMA_SQL = ${JSON.stringify(schemaSql)};
`;
writeFileSync(path.join(webRoot, 'src', 'lib', 'db', 'schema.generated.ts'), schemaModule);

/* ---------------------------------- artifacts ------------------------------------- */
const artifactsDir = path.join(repoRoot, 'services', 'ml', 'artifacts');
const noshowPath = path.join(artifactsDir, 'noshow_model.json');
const demandPath = path.join(artifactsDir, 'demand_forecast.json');

const noshow = existsSync(noshowPath) ? JSON.parse(readFileSync(noshowPath, 'utf8')) : null;
const demand = existsSync(demandPath) ? JSON.parse(readFileSync(demandPath, 'utf8')) : null;

const artifactsModule = `// AUTO-GENERATED from services/ml/artifacts — do not edit by hand.
// Regenerate the models with: cd services/ml && python -m medflow_ml.train_all
/* eslint-disable */
export const NOSHOW_ARTIFACT_JSON: unknown = ${toTsLiteral(noshow)};
export const DEMAND_ARTIFACT_JSON: unknown = ${toTsLiteral(demand)};
export const ARTIFACTS_GENERATED_AT = ${JSON.stringify(new Date().toISOString())};
`;
writeFileSync(path.join(webRoot, 'src', 'data', 'artifacts.generated.ts'), artifactsModule);

console.log(
  `[sync] schema: ${(schemaSql.length / 1024).toFixed(1)} kB | ` +
    `no-show artifact: ${noshow ? 'ok' : 'missing'} | demand artifact: ${demand ? 'ok' : 'missing'}`,
);
