/**
 * MEDFLOW INTELLIGENCE — database access layer.
 *
 * One Postgres dialect, two drivers:
 *   • `pg`      — any managed PostgreSQL (Supabase / Railway / RDS) via DATABASE_URL;
 *   • `pglite`  — embedded PostgreSQL (wasm) for zero-config local demo runs.
 *
 * The exported surface is intentionally tiny (query/exec) so business code stays portable
 * and the same SQL — and the same migrations — run in both environments.
 */

import type { Dataset } from '../../data/generator';

export type DbDialect = 'pglite' | 'pg';
export type DbRow = Record<string, any>;

export interface DbClient {
  readonly dialect: DbDialect;
  readonly target: string;
  query<T = DbRow>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  /** Runs `fn` inside a real transaction (BEGIN/COMMIT/ROLLBACK). */
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
}

const globalForDb = globalThis as unknown as {
  __medflowDb?: Promise<DbClient>;
  __medflowBootstrap?: Promise<BootstrapInfo>;
};

export interface BootstrapInfo {
  seeded: boolean;
  seededAt: string | null;
  rows: Record<string, number>;
  durationMs: number;
}

function describeTarget(): string {
  const url = process.env.DATABASE_URL;
  if (!url) return 'embedded: PGlite';
  try {
    const parsed = new URL(url);
    return `postgres: ${parsed.hostname}`;
  } catch {
    return 'postgres';
  }
}

async function createPgClient(connectionString: string): Promise<DbClient> {
  const { Pool } = await import('pg');
  const pool = new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX ?? 4),
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 30_000,
    ssl: /sslmode=disable/.test(connectionString) ? undefined : { rejectUnauthorized: false },
  });
  return {
    dialect: 'pg',
    target: describeTarget(),
    async query<T>(sql: string, params?: unknown[]): Promise<T[]> {
      const result = await pool.query(sql, params as any[]);
      return result.rows as T[];
    },
    async exec(sql: string) {
      await pool.query(sql);
    },
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      const tx: DbClient = {
        dialect: 'pg',
        target: describeTarget(),
        async query<R>(sql: string, params?: unknown[]): Promise<R[]> {
          const result = await client.query(sql, params as any[]);
          return result.rows as R[];
        },
        async exec(sql: string) {
          await client.query(sql);
        },
        transaction: async <U>(inner: (tx2: DbClient) => Promise<U>) => inner(tx),
      };
      try {
        await client.query('BEGIN');
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

async function createPgliteClient(): Promise<DbClient> {
  const [{ PGlite }, path] = await Promise.all([import('@electric-sql/pglite'), import('node:path')]);
  const dir = process.env.PGLITE_DIR ?? path.join(process.cwd(), '.pgdata');
  const db = await PGlite.create(dir);
  return {
    dialect: 'pglite',
    target: `embedded: ${dir}`,
    async query<T>(sql: string, params?: unknown[]): Promise<T[]> {
      const result = await db.query<T>(sql, params as any[]);
      return result.rows as T[];
    },
    async exec(sql: string) {
      await db.exec(sql);
    },
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) => {
        const wrapper: DbClient = {
          dialect: 'pglite',
          target: `embedded: ${dir}`,
          async query<R>(sql: string, params?: unknown[]): Promise<R[]> {
            const result = await tx.query<R>(sql, params as any[]);
            return result.rows as R[];
          },
          async exec(sql: string) {
            await tx.exec(sql);
          },
          transaction: async <U>(inner: (tx2: DbClient) => Promise<U>) => inner(wrapper),
        };
        return fn(wrapper);
      });
    },
  };
}

export function getDb(): Promise<DbClient> {
  if (!globalForDb.__medflowDb) {
    const url = process.env.DATABASE_URL;
    globalForDb.__medflowDb = (url ? createPgClient(url) : createPgliteClient()).catch((error) => {
      globalForDb.__medflowDb = undefined;
      throw error;
    });
  }
  return globalForDb.__medflowDb;
}

/**
 * Ensures the schema exists and the demo dataset is loaded exactly once.
 * Safe to call from any request handler — the work is memoised per process and guarded by a
 * database-side lock row, so parallel serverless invocations cannot double-seed.
 */
export function ensureReady(): Promise<BootstrapInfo> {
  if (!globalForDb.__medflowBootstrap) {
    globalForDb.__medflowBootstrap = bootstrap().catch((error) => {
      globalForDb.__medflowBootstrap = undefined;
      throw error;
    });
  }
  return globalForDb.__medflowBootstrap;
}

async function bootstrap(): Promise<BootstrapInfo> {
  const started = Date.now();
  const db = await getDb();
  const { SCHEMA_SQL } = await import('./schema.generated');
  await db.exec(SCHEMA_SQL);

  const seeded = await db.query<{ value: string }>(
    `SELECT value FROM system_meta WHERE key = 'seeded_at'`,
  );
  if (seeded.length > 0) {
    return {
      seeded: false,
      seededAt: seeded[0].value,
      rows: await countRows(db),
      durationMs: Date.now() - started,
    };
  }

  // Acquire the bootstrap lock (one row, unique key).
  const lock = await db.query<{ key: string }>(
    `INSERT INTO system_meta (key, value, updated_at) VALUES ('bootstrap_lock', $1, $2)
     ON CONFLICT (key) DO NOTHING RETURNING key`,
    [new Date().toISOString(), new Date().toISOString()],
  );

  if (lock.length === 0) {
    // Another process is seeding — wait for it instead of duplicating work.
    for (let attempt = 0; attempt < 150; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const ready = await db.query<{ value: string }>(
        `SELECT value FROM system_meta WHERE key = 'seeded_at'`,
      );
      if (ready.length > 0) {
        return {
          seeded: false,
          seededAt: ready[0].value,
          rows: await countRows(db),
          durationMs: Date.now() - started,
        };
      }
    }
    throw new Error('Bootstrap timeout: another process holds the seed lock');
  }

  try {
    const { buildDataset } = await import('../../data/generator');
    const { seedDatabase } = await import('./seed');
    const dataset: Dataset = buildDataset();
    const result = await seedDatabase(db, dataset);
    return {
      seeded: true,
      seededAt: result.seededAt,
      rows: result.rows,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    await db
      .query(`DELETE FROM system_meta WHERE key = 'bootstrap_lock'`)
      .catch(() => undefined);
    throw error;
  }
}

export async function countRows(db: DbClient): Promise<Record<string, number>> {
  const tables = [
    'branches',
    'specialties',
    'rooms',
    'doctors',
    'shifts',
    'patients',
    'appointments',
    'slots',
    'waitlist',
    'recommendations',
    'audit_events',
    'outreach_tasks',
    'unmet_demand',
    'patient_requests',
  ];
  const counts: Record<string, number> = {};
  for (const table of tables) {
    const rows = await db.query<{ count: string }>(`SELECT COUNT(*)::int AS count FROM ${table}`);
    counts[table] = Number(rows[0]?.count ?? 0);
  }
  return counts;
}

/** Typed helper: first row or null. */
export async function queryOne<T>(sql: string, params?: unknown[]): Promise<T | null> {
  const db = await ensureReady().then(() => getDb());
  const rows = await db.query<T>(sql, params);
  return rows[0] ?? null;
}
