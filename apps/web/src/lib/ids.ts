/**
 * Collision-safe identifiers for rows created at runtime (recommendations, audit events,
 * appointments, tasks, patient requests).
 *
 * Earlier builds used `Date.now().toString(36)` alone, which collides when two writes
 * land in the same millisecond (e.g. a batch of recommendations or two coordinators
 * clicking at once) — and `ON CONFLICT DO NOTHING` then dropped rows silently.
 * A timestamp prefix keeps ids sortable and readable in the audit log; 6 random bytes
 * make a collision practically impossible.
 */

import { randomBytes } from 'node:crypto';

export function newId(prefix: string): string {
  const time = Date.now().toString(36).toUpperCase();
  const rand = randomBytes(6).toString('hex').toUpperCase();
  return `${prefix}-${time}-${rand}`;
}

/**
 * Audit timestamps record *when a person actually acted* (wall clock), so the journal is
 * strictly ordered. Domain fields (booking_created_at, decided_at…) follow the frozen demo
 * clock instead — mixing the two in one column reordered events in the audit log.
 */
export function auditNow(): string {
  return new Date().toISOString();
}
