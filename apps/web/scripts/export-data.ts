/**
 * Exports the deterministic synthetic dataset to CSV for the Python ML pipeline.
 * The app itself seeds directly from the generator, so CSV and database are byte-identical
 * for the same seed/anchor (asserted by `tests/generator.test.ts`).
 *
 * Usage: npm run generate:data
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildDataset, datasetFacts } from '../src/data/generator';

const here = path.dirname(new URL(import.meta.url).pathname);
const repoRoot = path.resolve(here, '..', '..', '..');
const outDir = path.join(repoRoot, 'data', 'synthetic');
mkdirSync(outDir, { recursive: true });

const dataset = buildDataset();

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = value instanceof Date ? value.toISOString() : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function writeCsv<T extends object>(name: string, rows: T[]) {
  if (rows.length === 0) {
    writeFileSync(path.join(outDir, name), '');
    return;
  }
  const columns = Object.keys(rows[0]);
  const lines = [columns.join(',')];
  for (const row of rows) {
    const record = row as Record<string, unknown>;
    lines.push(columns.map((column) => csvEscape(record[column])).join(','));
  }
  writeFileSync(path.join(outDir, name), `${lines.join('\n')}\n`);
  console.log(`[export] ${name}: ${rows.length} rows`);
}

writeCsv('branches.csv', dataset.branches);
writeCsv('specialties.csv', dataset.specialties);
writeCsv('rooms.csv', dataset.rooms);
writeCsv('doctors.csv', dataset.doctors);
writeCsv('shifts.csv', dataset.shifts);
writeCsv('patients.csv', dataset.patients);
writeCsv('appointments.csv', dataset.appointments);
writeCsv('slots.csv', dataset.slots);
writeCsv('waitlist.csv', dataset.waitlist);

writeFileSync(
  path.join(outDir, 'meta.json'),
  `${JSON.stringify({ ...dataset.meta, facts: datasetFacts(dataset) }, null, 2)}\n`,
);
console.log(`[export] meta.json written → ${outDir}`);
