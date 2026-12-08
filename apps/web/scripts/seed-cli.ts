/**
 * `npm run seed` / `npm run seed:reset`
 *
 * Loads the deterministic synthetic dataset into the configured database
 * (PGlite by default, or PostgreSQL when DATABASE_URL is set).
 */

import { buildDataset } from '../src/data/generator';
import { getDb } from '../src/lib/db';
import { SCHEMA_SQL } from '../src/lib/db/schema.generated';
import { seedDatabase } from '../src/lib/db/seed';
import { assertNoDevServer } from '../src/lib/db/preflight';

async function main() {
  await assertNoDevServer();
  const force = process.argv.includes('--force');
  const db = await getDb();
  console.log(`[seed] target: ${db.target} (${db.dialect})`);
  await db.exec(SCHEMA_SQL);

  const existing = await db.query<{ value: string }>(
    `SELECT value FROM system_meta WHERE key = 'seeded_at'`,
  );
  if (existing.length > 0 && !force) {
    console.log(
      `[seed] dataset already present (seeded_at=${existing[0].value}). ` +
        'Use `npm run seed:reset` to regenerate.',
    );
    return;
  }

  const started = Date.now();
  const dataset = buildDataset();
  const result = await seedDatabase(db, dataset);
  const counts = await db.query<{ table_name: string }>(
    `SELECT 'appointments' AS table_name`,
  );
  void counts;
  console.log(`[seed] dataset ${dataset.meta.dataset_version} (seed=${dataset.meta.seed})`);
  console.log(`[seed] rows: ${JSON.stringify(result.rows)}`);
  console.log(`[seed] done in ${Date.now() - started} ms`);
  // PGlite keeps file handles open; close them so the CLI exits cleanly.
  process.exit(0);
}

main().catch((error) => {
  console.error('[seed] failed:', error);
  process.exit(1);
});
