/**
 * MEDFLOW INTELLIGENCE — platform configuration.
 *
 * All business-critical constants live here so that the API, the UI and the tests agree
 * on a single source of truth (risk thresholds, horizons, RBAC matrix, demo clock).
 */

export const PLATFORM = {
  name: 'MEDFLOW INTELLIGENCE',
  tagline: 'Smart Outpatient Operations Platform',
  network: 'MedLine Kazakhstan',
  version: '1.0.0',
  apiVersion: 'v1',
  /** Data snapshot the demo is anchored to. Regenerating the dataset updates this value. */
  anchorDate: '2026-12-07',
  demoNowTime: '11:00',
  seed: 42,
  datasetVersion: 'synthetic-2026.12.07-v1',
  historyDays: 90,
  futureDays: 14,
  forecastHorizonDays: 7,
  recommendationHorizonDays: 7,
  /** Risk categories are produced by thresholding the calibrated probability. */
  riskThresholds: { medium: 0.2, high: 0.4 },
  sla: { dashboardP95Ms: 1000, forecastMs: 10_000 },
} as const;

export type DemoRole =
  | 'ops_director'
  | 'branch_manager'
  | 'coordinator'
  | 'tech_admin';

export const DEMO_ROLES: DemoRole[] = ['ops_director', 'branch_manager', 'coordinator', 'tech_admin'];

export const ROLE_LABELS: Record<DemoRole, { ru: string; short: string; description: string }> = {
  ops_director: {
    ru: 'Операционный директор',
    short: 'Директор',
    description: 'Сводная аналитика по сети, кросс-филиальные сравнения, все решения',
  },
  branch_manager: {
    ru: 'Управляющий филиалом',
    short: 'Управляющий',
    description: 'Панель своего филиала, прогноз, подтверждение рекомендаций',
  },
  coordinator: {
    ru: 'Координатор расписания',
    short: 'Координатор',
    description: 'Работа со слотами, листом ожидания и обзвоном пациентов',
  },
  tech_admin: {
    ru: 'Технический администратор',
    short: 'Техадмин',
    description: 'Перегенерация демо-данных, health-check, паспорт модели',
  },
};

export type Permission =
  | 'view.network'
  | 'view.branch'
  | 'view.recommendations'
  | 'decide.recommendation'
  | 'outreach.create'
  | 'demand.manage'
  | 'requests.decide'
  | 'admin.seed'
  | 'admin.reset';

const ROLE_PERMISSIONS: Record<DemoRole, Permission[]> = {
  ops_director: [
    'view.network',
    'view.branch',
    'view.recommendations',
    'decide.recommendation',
    'outreach.create',
    'demand.manage',
    'requests.decide',
  ],
  branch_manager: ['view.branch', 'view.recommendations', 'decide.recommendation', 'outreach.create', 'demand.manage', 'requests.decide'],
  coordinator: ['view.branch', 'view.recommendations', 'decide.recommendation', 'outreach.create', 'demand.manage', 'requests.decide'],
  tech_admin: ['view.network', 'view.branch', 'view.recommendations', 'admin.seed', 'admin.reset'],
};

export function can(role: DemoRole | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function permissionsOf(role: DemoRole): Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

/** Rejection reasons are constrained so the audit log stays analysable. */
export const REJECTION_REASONS = [
  { code: 'patient_refused', label: 'Пациент отказался от предложенного времени' },
  { code: 'unreachable', label: 'Не удалось связаться с пациентом' },
  { code: 'doctor_unavailable', label: 'Врач недоступен / изменилась смена' },
  { code: 'prefers_other_branch', label: 'Пациент предпочитает другой филиал' },
  { code: 'duplicate_booking', label: 'У пациента уже есть активная запись' },
  { code: 'other', label: 'Другая причина (указать в комментарии)' },
] as const;

export const ACCEPT_REASONS = [
  { code: 'confirmed_by_phone', label: 'Пациент подтвердил время по телефону' },
  { code: 'matches_preference', label: 'Полностью совпадает с предпочтением пациента' },
  { code: 'clinically_urgent', label: 'Срочность по направлению врача' },
  { code: 'other', label: 'Другая причина (указать в комментарии)' },
] as const;

export const SPECIALTY_LABELS: Record<string, { ru: string; kz: string }> = {
  therapy: { ru: 'Терапия', kz: 'Терапия' },
  cardiology: { ru: 'Кардиология', kz: 'Кардиология' },
  pediatrics: { ru: 'Педиатрия', kz: 'Педиатрия' },
  neurology: { ru: 'Неврология', kz: 'Неврология' },
  dermatology: { ru: 'Дерматология', kz: 'Дерматология' },
  endocrinology: { ru: 'Эндокринология', kz: 'Эндокринология' },
};

export const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Запланирована',
  attended: 'Пациент пришёл',
  no_show: 'Неявка',
  cancelled: 'Отмена',
  free: 'Свободен',
  booked: 'Занят',
  blocked: 'Заблокирован',
  pending: 'Ожидает решения',
  accepted: 'Подтверждена',
  rejected: 'Отклонена',
  expired: 'Истекла',
  open: 'Открыто',
  converted: 'В листе ожидания',
  withdrawn: 'Отозвано',
  approved: 'Применён',
  declined: 'Отклонён',
  active: 'Активна',
  offered: 'Предложена',
  fulfilled: 'Закрыта',
};

export const CHANNEL_LABELS: Record<string, string> = {
  web: 'Сайт',
  call: 'Колл-центр',
  reception: 'Ресепшн',
  app: 'Мобильное приложение',
};
