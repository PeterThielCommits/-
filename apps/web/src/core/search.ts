/**
 * Единый поиск по платформе (питает командную палитру ⌘K).
 *
 * Ищет сразу в нескольких измерениях: экраны, быстрые действия, записи, лист ожидания,
 * рекомендации, филиалы и специальности. Каждый результат несёт готовую ссылку, поэтому палитра
 * не знает про доменную модель — только про `href`.
 *
 * Принципы:
 *  • ответ укладывается в ~50 мс (индексы по id и отбор LIMIT на каждую сущность);
 *  • пустой запрос отдаёт «быстрый переход», а не пустоту;
 *  • ранжирование прозрачное: точное совпадение → префикс → вхождение.
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import type { Filters } from './filters';
import { formatDateRu } from '../lib/time';

export type SearchItemType = 'action' | 'screen' | 'appointment' | 'waitlist' | 'recommendation' | 'branch' | 'specialty';

export interface SearchItem {
  id: string;
  type: SearchItemType;
  title: string;
  subtitle: string;
  href: string;
  /** Дополнительный бейдж: статус записи, срочность заявки, роль экрана. */
  badge?: string;
  /** Ключевые слова для клиентской фильтрации и подсветки (не показываются). */
  keywords?: string;
}

export interface SearchGroup {
  type: SearchItemType;
  label: string;
  items: SearchItem[];
}

export interface SearchResponse {
  query: string;
  groups: SearchGroup[];
  total: number;
  took_ms: number;
  suggestions: string[];
}

const GROUP_LABELS: Record<SearchItemType, string> = {
  action: 'Действия',
  screen: 'Экраны',
  appointment: 'Записи',
  waitlist: 'Лист ожидания',
  recommendation: 'Рекомендации',
  branch: 'Филиалы',
  specialty: 'Специальности',
};

const GROUP_ORDER: SearchItemType[] = [
  'action',
  'screen',
  'appointment',
  'waitlist',
  'recommendation',
  'branch',
  'specialty',
];

export const SEARCH_ACTIONS: SearchItem[] = [
  {
    id: 'action:report',
    type: 'action',
    title: 'Отчёт недели для руководителя',
    subtitle: 'Одностраничный отчёт: KPI, прогноз, риски, качество данных',
    href: '/report',
    badge: 'Отчёт',
    keywords: 'report отчёт неделя руководитель pdf печать',
  },
  {
    id: 'action:simulate',
    type: 'action',
    title: 'Смоделировать сценарий недели',
    subtitle: 'Что будет, если охватить напоминанием больше записей',
    href: '/simulator',
    badge: 'Симулятор',
    keywords: 'simulate сценарий что если обзвон смены перебронирование',
  },
  {
    id: 'action:export',
    type: 'action',
    title: 'Выгрузить записи в CSV',
    subtitle: 'Полный срез за период, а не только текущая страница',
    href: '/api/v1/export?entity=appointments',
    badge: 'CSV',
    keywords: 'export выгрузка csv excel скачать',
  },
  {
    id: 'action:audit',
    type: 'action',
    title: 'Проверить журнал решений',
    subtitle: 'Кто, когда и почему подтвердил предложение',
    href: '/audit',
    badge: 'Аудит',
    keywords: 'audit журнал аудит решения история',
  },
  {
    id: 'action:model',
    type: 'action',
    title: 'Паспорт модели и качество данных',
    subtitle: 'Метрики, калибровка, утечки, живые проверки целостности',
    href: '/model',
    badge: 'ML',
    keywords: 'model модель метрики качество данных',
  },
];

export const SEARCH_SCREENS: SearchItem[] = [
  {
    id: 'screen:overview',
    type: 'screen',
    title: 'Обзор сети',
    subtitle: 'KPI, что делать сегодня, динамика и алерты',
    href: '/',
    keywords: 'обзор dashboard kpi главная сводка',
  },
  {
    id: 'screen:appointments',
    type: 'screen',
    title: 'Записи и риски',
    subtitle: 'Реестр записей, риск неявки, факторы',
    href: '/appointments',
    keywords: 'записи appointments риск риск неявки реестр',
  },
  {
    id: 'screen:forecast',
    type: 'screen',
    title: 'Прогноз на 7 дней',
    subtitle: 'Факт против прогноза, WAPE, разрез по филиалам',
    href: '/forecast',
    keywords: 'прогноз forecast спрос wape',
  },
  {
    id: 'screen:capacity',
    type: 'screen',
    title: 'Мощность и слоты',
    subtitle: 'Загрузка врачей и кабинетов, свободные окна',
    href: '/capacity',
    keywords: 'мощность capacity слоты загрузка врачи кабинеты',
  },
  {
    id: 'screen:plan',
    type: 'screen',
    title: 'План смен',
    subtitle: 'Спрос в минутах против мощности: где не хватает смен и слотов',
    href: '/plan',
    keywords: 'план смен мощность дефицит staffing plan capacity',
  },
  {
    id: 'screen:intelligence',
    type: 'screen',
    title: 'Аналитика мощности',
    subtitle: 'Тепловая карта день × час, отклонения, лента рекомендаций',
    href: '/intelligence',
    keywords: 'аналитика тепловая карта heatmap отклонения аномалии z-score ассистент рекомендации',
  },
  {
    id: 'screen:demand',
    type: 'screen',
    title: 'Неудовлетворённый спрос',
    subtitle: 'Обращения без подходящего времени и сравнение со свободной мощностью',
    href: '/demand',
    keywords: 'неудовлетворённый спрос unmet demand обращения дефицит мощность',
  },
  {
    id: 'screen:patient',
    type: 'screen',
    title: 'Подтверждения пациентов',
    subtitle: 'Пациентский канал: подтверждение, отмена, перенос, предложения',
    href: '/patient',
    keywords: 'пациент канал подтверждение отмена перенос согласие слот возврат',
  },
  {
    id: 'screen:recommendations',
    type: 'screen',
    title: 'Рекомендации',
    subtitle: 'Пары «заявка ↔ слот» с проверкой ограничений',
    href: '/recommendations',
    keywords: 'рекомендации recommendations лист ожидания слоты ограничения',
  },
  {
    id: 'screen:outreach',
    type: 'screen',
    title: 'Обзвон пациентов',
    subtitle: 'Очередь звонков по риску, задачи и исходы',
    href: '/outreach',
    keywords: 'обзвон outreach звонки напоминания подтверждение',
  },
  {
    id: 'screen:simulator',
    type: 'screen',
    title: 'Сценарии недели',
    subtitle: 'Песочница решений с прозрачной математикой',
    href: '/simulator',
    keywords: 'сценарии simulator что если песочница',
  },
  {
    id: 'screen:report',
    type: 'screen',
    title: 'Отчёт недели',
    subtitle: 'Печатная версия для руководителя (PDF через печать)',
    href: '/report',
    keywords: 'отчёт report печать pdf руководитель',
  },
  {
    id: 'screen:audit',
    type: 'screen',
    title: 'Журнал аудита',
    subtitle: 'Неизменяемый след всех решений',
    href: '/audit',
    keywords: 'аудит audit журнал',
  },
  {
    id: 'screen:model',
    type: 'screen',
    title: 'Статус модели',
    subtitle: 'Метрики, калибровка, утечки, качество данных',
    href: '/model',
    keywords: 'модель model статус метрики',
  },
  {
    id: 'screen:docs',
    type: 'screen',
    title: 'API-контракт',
    subtitle: 'OpenAPI и живой запуск запросов',
    href: '/docs',
    keywords: 'api документация openapi docs контракт',
  },
];

function normalize(value: string): string {
  return value.trim().toUpperCase();
}

function rank(haystack: string, needle: string): number {
  const text = haystack.toUpperCase();
  if (text === needle) return 0;
  if (text.startsWith(needle)) return 1;
  if (text.includes(needle)) return 2;
  return 3;
}

function sortByRelevance(items: SearchItem[], query: string): SearchItem[] {
  const needle = normalize(query);
  return [...items].sort((a, b) => {
    const rankA = rank(a.title, needle);
    const rankB = rank(b.title, needle);
    if (rankA !== rankB) return rankA - rankB;
    return a.title.localeCompare(b.title, 'ru');
  });
}

const MAX_PER_GROUP = 6;

export async function searchAll(
  rawQuery: string,
  filters: Filters,
  ctxIn?: ClinicContext,
): Promise<SearchResponse> {
  const started = performance.now();
  const ctx = ctxIn ?? (await getClinicContext());
  const query = rawQuery.trim().slice(0, 64);
  const needle = normalize(query);

  const suggestions = [
    'APT-014015',
    'PAT-00489',
    'WL-0008',
    'rec',
    'терапия',
    'Алматы',
    'Астана',
    'высокий риск',
  ];

  // Пустой запрос — «быстрый переход»: экраны и действия всегда под рукой.
  if (needle.length === 0) {
    return {
      query,
      groups: [
        { type: 'screen', label: GROUP_LABELS.screen, items: SEARCH_SCREENS.slice(0, 6) },
        { type: 'action', label: GROUP_LABELS.action, items: SEARCH_ACTIONS.slice(0, 4) },
      ],
      total: 10,
      took_ms: Math.round((performance.now() - started) * 10) / 10,
      suggestions,
    };
  }

  await ensureReady();
  const db = await getDb();
  const like = `%${query}%`;
  const groups: SearchGroup[] = [];

  const actionHits = SEARCH_ACTIONS.filter((item) =>
    [item.title, item.subtitle, item.keywords ?? ''].some((value) => normalize(value).includes(needle)),
  );
  const screenHits = SEARCH_SCREENS.filter((item) =>
    [item.title, item.subtitle, item.keywords ?? ''].some((value) => normalize(value).includes(needle)),
  );

  const appointmentRows = await db.query<Record<string, any>>(
    `SELECT a.appointment_id, a.patient_ref, a.status, a.scheduled_start_at, a.branch_id,
            b.name_ru AS branch_name, d.display_name_ru AS doctor_name
       FROM appointments a
       JOIN branches b ON b.branch_id = a.branch_id
       JOIN doctors d ON d.doctor_id = a.doctor_id
      WHERE upper(a.appointment_id) LIKE upper($1) OR upper(a.patient_ref) LIKE upper($1)
      ORDER BY a.scheduled_start_at DESC
      LIMIT ${MAX_PER_GROUP}`,
    [like],
  );

  const waitlistRows = await db.query<Record<string, any>>(
    `SELECT w.entry_id, w.patient_ref, w.specialty, w.urgency, w.status, w.created_at,
            b.name_ru AS branch_name, sp.name_ru AS specialty_name
       FROM waitlist w
       JOIN branches b ON b.branch_id = w.branch_id
       JOIN specialties sp ON sp.specialty = w.specialty
      WHERE upper(w.entry_id) LIKE upper($1) OR upper(w.patient_ref) LIKE upper($1)
      ORDER BY w.created_at
      LIMIT ${MAX_PER_GROUP}`,
    [like],
  );

  const recommendationRows = await db.query<Record<string, any>>(
    `SELECT r.id, r.status, r.score, r.created_at, w.patient_ref
       FROM recommendations r
       JOIN waitlist w ON w.entry_id = r.waitlist_entry_id
      WHERE upper(r.id) LIKE upper($1) OR upper(w.patient_ref) LIKE upper($1)
      ORDER BY r.created_at DESC
      LIMIT ${MAX_PER_GROUP}`,
    [like],
  );

  const branchRows = await db.query<Record<string, any>>(
    `SELECT branch_id, name_ru, city,
            (SELECT count(*)::int FROM doctors d WHERE d.branch_id = b.branch_id) AS doctors
       FROM branches b
      WHERE upper(name_ru) LIKE upper($1) OR upper(name_kz) LIKE upper($1) OR upper(city) LIKE upper($1)
      LIMIT ${MAX_PER_GROUP}`,
    [like],
  );

  const specialtyRows = await db.query<Record<string, any>>(
    `SELECT specialty, name_ru, default_duration_minutes,
            (SELECT count(*)::int FROM doctors d WHERE d.specialty = s.specialty) AS doctors
       FROM specialties s
      WHERE upper(name_ru) LIKE upper($1) OR upper(name_kz) LIKE upper($1) OR upper(specialty) LIKE upper($1)
      LIMIT ${MAX_PER_GROUP}`,
    [like],
  );

  if (actionHits.length) groups.push({ type: 'action', label: GROUP_LABELS.action, items: sortByRelevance(actionHits, query).slice(0, MAX_PER_GROUP) });
  if (screenHits.length) groups.push({ type: 'screen', label: GROUP_LABELS.screen, items: sortByRelevance(screenHits, query).slice(0, MAX_PER_GROUP) });

  if (appointmentRows.length) {
    groups.push({
      type: 'appointment',
      label: GROUP_LABELS.appointment,
      items: appointmentRows.map((row) => ({
        id: `appointment:${row.appointment_id}`,
        type: 'appointment',
        title: row.appointment_id,
        subtitle: `${row.patient_ref} · ${row.branch_name} · ${row.doctor_name} · ${formatDateRu(row.scheduled_start_at)}`,
        href: `/appointments?q=${encodeURIComponent(row.appointment_id)}`,
        badge: STATUS_LABELS[String(row.status)] ?? String(row.status),
      })),
    });
  }

  if (waitlistRows.length) {
    groups.push({
      type: 'waitlist',
      label: GROUP_LABELS.waitlist,
      items: waitlistRows.map((row) => ({
        id: `waitlist:${row.entry_id}`,
        type: 'waitlist',
        title: row.entry_id,
        subtitle: `${row.patient_ref} · ${row.specialty_name} · ${row.branch_name}`,
        href: '/recommendations',
        badge: URGENCY_LABELS[String(row.urgency)] ?? String(row.urgency),
      })),
    });
  }

  if (recommendationRows.length) {
    groups.push({
      type: 'recommendation',
      label: GROUP_LABELS.recommendation,
      items: recommendationRows.map((row) => ({
        id: `recommendation:${row.id}`,
        type: 'recommendation',
        title: row.id,
        subtitle: `${row.patient_ref} · score ${Number(row.score).toFixed(2)}`,
        href: '/recommendations',
        badge: RECOMMENDATION_LABELS[String(row.status)] ?? String(row.status),
      })),
    });
  }

  if (branchRows.length) {
    groups.push({
      type: 'branch',
      label: GROUP_LABELS.branch,
      items: branchRows.map((row) => ({
        id: `branch:${row.branch_id}`,
        type: 'branch',
        title: row.name_ru,
        subtitle: `${row.city} · ${row.doctors} врачей · срез по филиалу`,
        href: `/?branch=${encodeURIComponent(row.branch_id)}`,
        badge: 'Филиал',
      })),
    });
  }

  if (specialtyRows.length) {
    groups.push({
      type: 'specialty',
      label: GROUP_LABELS.specialty,
      items: specialtyRows.map((row) => ({
        id: `specialty:${row.specialty}`,
        type: 'specialty',
        title: row.name_ru,
        subtitle: `${row.doctors} врачей · приём ${row.default_duration_minutes} мин`,
        href: `/?specialty=${encodeURIComponent(row.specialty)}`,
        badge: 'Специальность',
      })),
    });
  }

  const ordered = groups.sort(
    (a, b) => GROUP_ORDER.indexOf(a.type) - GROUP_ORDER.indexOf(b.type),
  );
  const total = ordered.reduce((sum, group) => sum + group.items.length, 0);

  // Срез фильтра (филиал/специальность) доступен в подсказке: поиск не сужает результаты,
  // чтобы координатор не «терял» пациента из-за активного фильтра.
  void filters;

  return {
    query,
    groups: ordered,
    total,
    took_ms: Math.round((performance.now() - started) * 10) / 10,
    suggestions,
  };
}

const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Запланирована',
  attended: 'Пришёл',
  no_show: 'Неявка',
  cancelled: 'Отменена',
};

const URGENCY_LABELS: Record<string, string> = {
  high: 'Срочно',
  medium: 'Средне',
  low: 'Планово',
};

const RECOMMENDATION_LABELS: Record<string, string> = {
  pending: 'Ожидает решения',
  accepted: 'Подтверждена',
  rejected: 'Отклонена',
  expired: 'Истекла',
};
