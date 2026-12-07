/**
 * SQL helpers shared across repositories.
 *
 * `clinicDay(expr)` is the single way to bucket a `timestamptz` into an Asia/Almaty calendar
 * day. It is expressed as a fixed +05:00 shift instead of `AT TIME ZONE 'Asia/Almaty'` so the
 * query runs identically on managed PostgreSQL and on the embedded wasm build (no tz database
 * dependency), and it never depends on the server's timezone setting.
 */

export const CLINIC_OFFSET_HOURS = 5;

export function clinicDay(expression: string): string {
  return `to_char((${expression} + interval '${CLINIC_OFFSET_HOURS} hours') at time zone 'UTC', 'YYYY-MM-DD')`;
}

export function clinicHour(expression: string): string {
  return `extract(hour from (${expression} + interval '${CLINIC_OFFSET_HOURS} hours'))::int`;
}

export function clinicWeekday(expression: string): string {
  return `extract(isodow from (${expression} + interval '${CLINIC_OFFSET_HOURS} hours'))::int`;
}

export type SqlParam = string | number | boolean | null | string[];

export function placeholders(count: number, offset = 1): string {
  return Array.from({ length: count }, (_, index) => `$${index + offset}`).join(', ');
}

/** Builds `col = $3` style predicates that are skipped when a filter is null. */
export function optionalEq(column: string, value: string | null, paramIndex: number): { sql: string; params: unknown[] } {
  if (!value) return { sql: 'TRUE', params: [] };
  return { sql: `${column} = $${paramIndex}`, params: [value] };
}
