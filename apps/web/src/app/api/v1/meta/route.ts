import { ok, route, resolveRole } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { getDb, ensureReady } from '@/lib/db';
import {
  DEMO_ROLES,
  PLATFORM,
  REJECTION_REASONS,
  ACCEPT_REASONS,
  ROLE_LABELS,
  permissionsOf,
} from '@/core/config';
import { artifactDiagnostics } from '@/core/model';
import { buildOpenApiSpec, API_VERSION } from '@/lib/openapi';
import { WRITE_LIMIT, WRITE_WINDOW_MS } from '@/lib/rate-limit';
import { addDays } from '@/lib/time';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/meta — справочники для фильтров, роли и «паспорт сервиса».
 *
 * Блок `service` появился для интеграторов и жюри: версия API, число маршрутов (считается из
 * самого OpenAPI-спека, а не вписано руками), состав контура и правило лимита на мутации.
 */
export const GET = route(async (request) => {
  await ensureReady();
  const db = await getDb();
  const ctx = await getClinicContext();
  const role = resolveRole(request);

  const [branches, specialties] = await Promise.all([
    db.query<Record<string, unknown>>(
      `SELECT b.branch_id, b.name_ru, b.name_kz, b.city, b.city_zone, b.active,
              (SELECT count(*)::int FROM doctors d WHERE d.branch_id = b.branch_id AND d.active) AS doctors,
              (SELECT count(*)::int FROM appointments a WHERE a.branch_id = b.branch_id) AS appointments
       FROM branches b ORDER BY b.name_ru`,
    ),
    db.query<Record<string, unknown>>(
      `SELECT specialty, name_ru, name_kz, default_duration_minutes,
              (SELECT count(*)::int FROM doctors d WHERE d.specialty = s.specialty AND d.active) AS doctors
       FROM specialties s ORDER BY name_ru`,
    ),
  ]);

  return ok({
    platform: {
      name: PLATFORM.name,
      tagline: PLATFORM.tagline,
      network: PLATFORM.network,
      version: PLATFORM.version,
      api_version: PLATFORM.apiVersion,
      anchor_date: ctx.anchorDate,
      demo_now: ctx.demoNow,
      dataset_version: ctx.datasetVersion,
      data_statement:
        'Все данные синтетические. В системе нет реальных ФИО, ИИН, телефонов, адресов и медицинских карт.',
    },
    filters: {
      default_from: addDays(ctx.anchorDate, -6),
      default_to: ctx.anchorDate,
      min_date: ctx.historyStart,
      max_date: addDays(ctx.anchorDate, 14),
      forecast_horizon_days: PLATFORM.forecastHorizonDays,
      recommendation_horizon_days: PLATFORM.recommendationHorizonDays,
    },
    risk_thresholds: PLATFORM.riskThresholds,
    branches: branches.map((row) => ({
      branch_id: String(row.branch_id),
      name: String(row.name_ru),
      name_kz: String(row.name_kz),
      city: String(row.city),
      city_zone: String(row.city_zone),
      doctors: Number(row.doctors),
      appointments: Number(row.appointments),
      active: Boolean(row.active),
    })),
    specialties: specialties.map((row) => ({
      code: String(row.specialty),
      name: String(row.name_ru),
      name_kz: String(row.name_kz),
      default_duration_minutes: Number(row.default_duration_minutes),
      doctors: Number(row.doctors),
    })),
    roles: DEMO_ROLES.map((code) => ({
      code,
      label: ROLE_LABELS[code].ru,
      short: ROLE_LABELS[code].short,
      description: ROLE_LABELS[code].description,
      permissions: permissionsOf(code),
    })),
    current_role: role,
    reasons: { reject: REJECTION_REASONS, accept: ACCEPT_REASONS },
    service: (() => {
      const spec = buildOpenApiSpec();
      const paths = spec.paths as unknown as Record<string, Record<string, { tags?: readonly string[] }>>;
      const tags = new Set<string>();
      for (const path of Object.values(paths)) {
        for (const operation of Object.values(path)) {
          for (const tag of operation?.tags ?? []) tags.add(tag);
        }
      }
      return {
        api_version: API_VERSION,
        openapi: '/api/v1/openapi.json',
        docs: '/docs',
        documented_paths: Object.keys(paths).length,
        tags: [...tags].sort(),
        languages: ['ru', 'kz'],
        exports: ['csv', 'print-pdf'],
        read_only_routes: ['/simulate', '/simulate/whatif', '/report/weekly', '/plan/capacity', '/search'],
        request_id_header: 'x-request-id',
        rate_limit: {
          scope: 'мутации: симулятор, рекомендации, обзвон, админ, пациентский канал, спрос',
          requests: WRITE_LIMIT,
          window_seconds: Math.round(WRITE_WINDOW_MS / 1000),
          headers: ['retry-after', 'x-ratelimit-remaining', 'x-ratelimit-reset'],
        },
      };
    })(),
    capabilities: {
      ml_enabled: ctx.mlEnabled,
      noshow_model: artifactDiagnostics().noshow_loaded,
      demand_model: artifactDiagnostics().demand_loaded,
      seeding_allowed: process.env.MEDFLOW_ALLOW_RESEED !== 'false',
      database: ctx.dialect,
      counts: ctx.counts,
    },
  });
});
