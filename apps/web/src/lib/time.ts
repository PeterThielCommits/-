/**
 * MEDFLOW INTELLIGENCE — clinic-time helpers.
 *
 * The whole platform operates in one fixed clinic timezone (Asia/Almaty, UTC+5, no DST).
 * Every timestamp is stored as `timestamptz`; presentation and "day" bucketing always use
 * the clinic offset, never the server timezone.
 *
 * NOTE: the demo runs against a frozen data snapshot ("demo clock"). All date logic in the
 * app must therefore use the explicit clock passed in from the database metadata instead of
 * `Date.now()` — this keeps KPIs, forecasts and slot eligibility consistent and reproducible.
 */

export const CLINIC_TZ = 'Asia/Almaty';
export const CLINIC_TZ_LABEL = 'UTC+5 (Алматы)';
export const CLINIC_OFFSET_MINUTES = 5 * 60;
const MS_MINUTE = 60_000;
const MS_DAY = 86_400_000;

const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));

/** Convert an instant to "clinic wall clock" expressed as a UTC-based Date (offset applied). */
function clinicDate(ms: number): Date {
  return new Date(ms + CLINIC_OFFSET_MINUTES * MS_MINUTE);
}

/** Calendar day key (`YYYY-MM-DD`) of an instant, in clinic time. */
export function dayKey(ms: number): string {
  const d = clinicDate(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** First instant (00:00) of a clinic calendar day. */
export function dayStartMs(day: string): number {
  return Date.parse(`${day}T00:00:00+05:00`);
}

/** Add N days to a day key. */
export function addDays(day: string, n: number): string {
  return dayKey(dayStartMs(day) + n * MS_DAY);
}

/** Whole days between two day keys (b - a). */
export function diffDays(b: string, a: string): number {
  return Math.round((dayStartMs(b) - dayStartMs(a)) / MS_DAY);
}

/** Instant for a clinic day at `minutes` after midnight. */
export function atMinutes(day: string, minutes: number): number {
  return dayStartMs(day) + minutes * MS_MINUTE;
}

/** ISO weekday: 1 = Monday ... 7 = Sunday (clinic time). */
export function isoWeekday(day: string): number {
  const dow = clinicDate(dayStartMs(day)).getUTCDay(); // 0 = Sunday
  return dow === 0 ? 7 : dow;
}

/** ISO-8601 string with the fixed clinic offset, e.g. 2026-12-07T11:00:00+05:00. */
export function isoLocal(ms: number): string {
  const d = clinicDate(ms);
  return (
    `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}+05:00`
  );
}

/** Accepts Date (from pg), ISO string or epoch ms → epoch ms. */
export function toMs(value: Date | string | number): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  return Date.parse(value);
}

/** `07.12.2026` */
export function formatDateRu(value: Date | string | number): string {
  const d = clinicDate(toMs(value));
  return `${pad2(d.getUTCDate())}.${pad2(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
}

/** `07.12.2026, 11:00` */
export function formatDateTimeRu(value: Date | string | number): string {
  const d = clinicDate(toMs(value));
  return `${formatDateRu(value)}, ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** `11:00` */
export function formatTime(value: Date | string | number): string {
  const d = clinicDate(toMs(value));
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** `08–14 дек` style short label used by chart axes. */
const MONTHS_SHORT_RU = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const WEEKDAYS_SHORT_RU = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export function weekdayShortRu(day: string): string {
  return WEEKDAYS_SHORT_RU[isoWeekday(day) - 1];
}

export function dayMonthRu(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS_SHORT_RU[m - 1]}`;
}

export function dayMonthWeekdayRu(day: string): string {
  return `${weekdayShortRu(day)}, ${dayMonthRu(day)}`;
}

/** Human duration: 45 → "45 мин", 120 → "2 ч". */
export function formatMinutes(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m} мин`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest === 0 ? `${h} ч` : `${h} ч ${rest} мин`;
}

/** Difference in minutes between two instants. */
export function minutesBetween(from: Date | string | number, to: Date | string | number): number {
  return Math.round((toMs(to) - toMs(from)) / MS_MINUTE);
}

export const CLINIC_HOUR_START = 8;
export const CLINIC_HOUR_END = 19;
