/**
 * Серверный экспорт данных (CSV).
 *
 * Зачем отдельно от клиентского `lib/csv.ts`: страница отдаёт только текущую страницу
 * (≤ 200 строк), а координатору нужен **весь** срез за период — например, для сверки с
 * бухгалтерией или для проверки модели аналитиком.
 *
 * Формат выбран под Excel с русской локалью: UTF-8 c BOM, разделитель `;`, CRLF-переносы,
 * кавычки по RFC 4180. Имена файлов — латиницей (некоторые почтовые клиенты ломают кириллицу).
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import { clinicDay } from './sql';
import type { Filters } from './filters';

export type ExportEntity = 'appointments' | 'waitlist' | 'recommendations' | 'audit';

export interface ExportResult {
  entity: ExportEntity;
  filename: string;
  csv: string;
  rows: number;
  columns: string[];
}

const MAX_ROWS = 20_000;

interface Column {
  key: string;
  label: string;
}

function escapeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** RFC 4180 + BOM: Excel открывает кириллицу без «кракозябр» и без диалога импорта. */
export function buildCsv(columns: Column[], rows: Array<Record<string, unknown>>): string {
  const header = columns.map((column) => escapeCell(column.label)).join(';');
  const body = rows.map((row) => columns.map((column) => escapeCell(row[column.key])).join(';'));
  return `\uFEFF${[header, ...body].join('\r\n')}\r\n`;
}

function stamp(ctx: ClinicContext): string {
  return ctx.anchorDate.replace(/-/g, '');
}

const QUERIES: Record<
  ExportEntity,
  {
    title: string;
    columns: Column[];
    sql: (filters: Filters, demoNow: string) => { text: string; params: unknown[] };
    map: (row: Record<string, any>) => Record<string, unknown>;
  }
> = {
  appointments: {
    title: 'appointments',
    columns: [
      { key: 'appointment_id', label: 'ID записи' },
      { key: 'patient_ref', label: 'Пациент' },
      { key: 'branch', label: 'Филиал' },
      { key: 'specialty', label: 'Специальность' },
      { key: 'doctor', label: 'Врач' },
      { key: 'room_id', label: 'Кабинет' },
      { key: 'day', label: 'Дата' },
      { key: 'start_local', label: 'Начало (местное)' },
      { key: 'end_local', label: 'Конец (местное)' },
      { key: 'duration_minutes', label: 'Длительность, мин' },
      { key: 'status', label: 'Статус' },
      { key: 'booking_channel', label: 'Канал записи' },
      { key: 'appointment_type', label: 'Тип приёма' },
      { key: 'lead_time_days', label: 'Срок записи, дн' },
      { key: 'previous_no_shows', label: 'Неявок ранее' },
      { key: 'confirmation_status', label: 'Подтверждение' },
    ],
    sql: (filters) => {
      const params: unknown[] = [filters.fromMs, filters.toMs];
      const where = ['a.scheduled_start_at >= to_timestamp($1 / 1000.0)', 'a.scheduled_start_at < to_timestamp($2 / 1000.0)'];
      if (filters.branch) {
        params.push(filters.branch);
        where.push(`a.branch_id = $${params.length}`);
      }
      if (filters.specialty) {
        params.push(filters.specialty);
        where.push(`a.specialty = $${params.length}`);
      }
      return {
        text: `SELECT a.appointment_id, a.patient_ref, b.name_ru AS branch, sp.name_ru AS specialty,
                      d.display_name_ru AS doctor, a.room_id,
                      ${clinicDay('a.scheduled_start_at')} AS day,
                      to_char(a.scheduled_start_at + interval '5 hours', 'YYYY-MM-DD HH24:MI') AS start_local,
                      to_char(a.scheduled_end_at + interval '5 hours', 'YYYY-MM-DD HH24:MI') AS end_local,
                      a.duration_minutes, a.status, a.booking_channel, a.appointment_type,
                      a.lead_time_days, a.previous_no_shows, a.confirmation_status
                 FROM appointments a
                 JOIN branches b ON b.branch_id = a.branch_id
                 JOIN specialties sp ON sp.specialty = a.specialty
                 JOIN doctors d ON d.doctor_id = a.doctor_id
                WHERE ${where.join(' AND ')}
                ORDER BY a.scheduled_start_at
                LIMIT ${MAX_ROWS}`,
        params,
      };
    },
    map: (row) => row,
  },

  waitlist: {
    title: 'waitlist',
    columns: [
      { key: 'entry_id', label: 'ID заявки' },
      { key: 'patient_ref', label: 'Пациент' },
      { key: 'branch', label: 'Филиал' },
      { key: 'specialty', label: 'Специальность' },
      { key: 'required_duration_minutes', label: 'Нужно минут' },
      { key: 'created_local', label: 'Создана (местное)' },
      { key: 'waiting_days', label: 'Ждёт, дн' },
      { key: 'urgency', label: 'Срочность' },
      { key: 'preferred_window', label: 'Желаемое окно' },
      { key: 'status', label: 'Статус' },
    ],
    sql: (filters, demoNow) => {
      const params: unknown[] = [demoNow];
      const where = ["w.status = 'active'"];
      if (filters.branch) {
        params.push(filters.branch);
        where.push(`w.branch_id = $${params.length}`);
      }
      if (filters.specialty) {
        params.push(filters.specialty);
        where.push(`w.specialty = $${params.length}`);
      }
      return {
        text: `SELECT w.entry_id, w.patient_ref, b.name_ru AS branch, sp.name_ru AS specialty,
                      w.required_duration_minutes,
                      to_char(w.created_at + interval '5 hours', 'YYYY-MM-DD HH24:MI') AS created_local,
                      GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (to_timestamp($1, 'YYYY-MM-DD"T"HH24:MI:SSOF') - w.created_at)) / 86400))::int AS waiting_days,
                      w.urgency, w.preferred_window, w.status
                 FROM waitlist w
                 JOIN branches b ON b.branch_id = w.branch_id
                 JOIN specialties sp ON sp.specialty = w.specialty
                WHERE ${where.join(' AND ')}
                ORDER BY w.created_at
                LIMIT ${MAX_ROWS}`,
        params,
      };
    },
    map: (row) => row,
  },

  recommendations: {
    title: 'recommendations',
    columns: [
      { key: 'id', label: 'ID предложения' },
      { key: 'status', label: 'Статус' },
      { key: 'score', label: 'Score' },
      { key: 'entry_id', label: 'Заявка' },
      { key: 'patient_ref', label: 'Пациент' },
      { key: 'slot_id', label: 'Слот' },
      { key: 'doctor', label: 'Врач' },
      { key: 'branch', label: 'Филиал' },
      { key: 'specialty', label: 'Специальность' },
      { key: 'slot_start_local', label: 'Слот (местное)' },
      { key: 'appointment_id', label: 'Ставшая запись' },
      { key: 'created_local', label: 'Создано' },
      { key: 'decided_local', label: 'Решение' },
      { key: 'constraints_passed', label: 'Пройдено ограничений' },
    ],
    sql: (filters) => {
      const params: unknown[] = [];
      const where: string[] = [];
      if (filters.branch) {
        params.push(filters.branch);
        where.push(`s.branch_id = $${params.length}`);
      }
      if (filters.specialty) {
        params.push(filters.specialty);
        where.push(`s.specialty = $${params.length}`);
      }
      return {
        text: `SELECT r.id, r.status, r.score, r.waitlist_entry_id AS entry_id, w.patient_ref,
                      r.slot_id, d.display_name_ru AS doctor, b.name_ru AS branch,
                      sp.name_ru AS specialty,
                      to_char(s.start_at + interval '5 hours', 'YYYY-MM-DD HH24:MI') AS slot_start_local,
                      r.appointment_id,
                      to_char(r.created_at + interval '5 hours', 'YYYY-MM-DD HH24:MI') AS created_local,
                      to_char(r.decided_at + interval '5 hours', 'YYYY-MM-DD HH24:MI') AS decided_local,
                      jsonb_array_length(
                        COALESCE((SELECT jsonb_agg(item) FROM jsonb_array_elements(r.constraints_checked) item
                                   WHERE (item->>'passed')::boolean), '[]'::jsonb)
                      ) AS constraints_passed
                 FROM recommendations r
                 JOIN slots s ON s.slot_id = r.slot_id
                 JOIN waitlist w ON w.entry_id = r.waitlist_entry_id
                 JOIN doctors d ON d.doctor_id = s.doctor_id
                 JOIN branches b ON b.branch_id = s.branch_id
                 JOIN specialties sp ON sp.specialty = s.specialty
                ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                ORDER BY r.created_at DESC
                LIMIT ${MAX_ROWS}`,
        params,
      };
    },
    map: (row) => row,
  },

  audit: {
    title: 'audit',
    columns: [
      { key: 'id', label: 'ID события' },
      { key: 'created_local', label: 'Когда (местное)' },
      { key: 'actor_role', label: 'Роль' },
      { key: 'action', label: 'Действие' },
      { key: 'reason_code', label: 'Код причины' },
      { key: 'reason', label: 'Причина' },
      { key: 'entity_type', label: 'Тип объекта' },
      { key: 'entity_id', label: 'Объект' },
      { key: 'payload', label: 'Контекст' },
    ],
    sql: () => ({
      text: `SELECT id,
                    to_char(created_at + interval '5 hours', 'YYYY-MM-DD HH24:MI:SS') AS created_local,
                    actor_role, action, reason_code, reason, entity_type, entity_id, payload
               FROM audit_events
              ORDER BY created_at DESC
              LIMIT ${MAX_ROWS}`,
      params: [],
    }),
    map: (row) => row,
  },
};

export async function buildExport(
  entity: ExportEntity,
  filters: Filters,
  ctx: ClinicContext,
): Promise<ExportResult> {
  await ensureReady();
  const db = await getDb();
  const spec = QUERIES[entity];
  const { text, params } = spec.sql(filters, ctx.demoNow);
  const raw = await db.query<Record<string, any>>(text, params);
  const rows = raw.map(spec.map);
  const csv = buildCsv(spec.columns, rows);
  const scope = [filters.branch ?? 'network', filters.specialty ?? 'all', filters.from, filters.to].join('_');
  return {
    entity,
    filename: `medflow-${spec.title}_${scope}_${stamp(ctx)}.csv`,
    csv,
    rows: rows.length,
    columns: spec.columns.map((column) => column.key),
  };
}

/** Разбор `?entity=` с понятной ошибкой вместо тихого дефолта. */
export function parseExportEntity(value: string | null): ExportEntity | null {
  if (!value) return 'appointments';
  return (['appointments', 'waitlist', 'recommendations', 'audit'] as const).includes(value as ExportEntity)
    ? (value as ExportEntity)
    : null;
}

/** Контекст нужен и для имени файла, и для meta-полей ответа. */
export async function exportWithContext(entity: ExportEntity, filters: Filters): Promise<ExportResult> {
  const ctx = await getClinicContext();
  return buildExport(entity, filters, ctx);
}
