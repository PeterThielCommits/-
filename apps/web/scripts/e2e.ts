/**
 * End-to-end smoke test of the running application.
 *
 * This is the "golden scenario" from the demo script, executed against real HTTP endpoints:
 *   overview → risk card → forecast → recommendations → human approval → audit → ML off/on.
 *
 * Usage:  npm run dev   (in another terminal)
 *         npm run test:e2e
 *
 * Env: BASE_URL (default http://localhost:3000), E2E_ROLE (default coordinator).
 */

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const ROLE = process.env.E2E_ROLE ?? 'coordinator';

let passed = 0;
let failed = 0;
const timings: Array<{ name: string; ms: number }> = [];

const green = (text: string) => `\u001b[32m${text}\u001b[0m`;
const red = (text: string) => `\u001b[31m${text}\u001b[0m`;
const dim = (text: string) => `\u001b[2m${text}\u001b[0m`;

function check(name: string, condition: boolean, detail?: string) {
  if (condition) {
    passed += 1;
    console.log(`  ${green('✓')} ${name}${detail ? dim(` — ${detail}`) : ''}`);
  } else {
    failed += 1;
    console.log(`  ${red('✗')} ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function api<T = any>(
  path: string,
  options: { method?: string; body?: unknown; role?: string | null } = {},
): Promise<{ status: number; data: T; ms: number; raw: any }> {
  const started = performance.now();
  const response = await fetch(`${BASE}/api/v1${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(options.role === null ? {} : { 'x-medflow-role': options.role ?? ROLE }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const raw = await response.json().catch(() => null);
  const ms = Math.round(performance.now() - started);
  return { status: response.status, data: (raw?.data ?? raw) as T, ms, raw };
}

async function postApi(path: string, body: unknown) {
  const started = performance.now();
  const response = await fetch(`${BASE}/api/v1${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await response.json();
  if (!response.ok) throw new Error(`POST ${path} -> HTTP ${response.status}: ${JSON.stringify(json).slice(0, 300)}`);
  return { data: json.data ?? json, ms: Math.round(performance.now() - started), status: response.status };
}

async function section(name: string, run: () => Promise<void>) {
  console.log(`\n${name}`);
  try {
    await run();
  } catch (error) {
    failed += 1;
    console.log(`  ${red('✗')} ${name} threw: ${(error as Error).message}`);
  }
}

async function main() {
  console.log(`MEDFLOW e2e smoke · ${BASE} · role=${ROLE}`);
  const health = await api('/health');
  if (health.status !== 200) {
    console.error(red(`API is not reachable at ${BASE} — start it with "npm run dev".`));
    process.exit(1);
  }
  timings.push({ name: 'GET /health', ms: health.ms });

  await section('1. Health & dataset', async () => {
    const rows = health.data.database?.rows ?? {};
    check('service reports ok', health.data.status === 'ok', health.data.status);
    check('database reachable', health.data.database?.ok === true, health.data.database?.dialect);
    check('appointments seeded', Number(rows.appointments) > 5_000, String(rows.appointments));
    check('ML artifacts loaded', health.data.ml?.noshow_artifact === true && health.data.ml?.demand_artifact === true);
    check('frozen demo clock', String(health.data.dataset?.demo_now ?? '').includes('2026-12-07'));
  });

  await section('2. Overview KPIs', async () => {
    const dashboard = await api('/dashboard/summary');
    timings.push({ name: 'GET /dashboard/summary', ms: dashboard.ms });
    check('dashboard responds < 3 s', dashboard.ms < 3_000, `${dashboard.ms} ms`);
    check('KPI list is not hardcoded (>= 6 cards)', (dashboard.data.kpis ?? []).length >= 6);
    const appointments = dashboard.data.kpis.find((kpi: any) => kpi.key === 'appointments');
    check('appointment KPI has numerator/denominator', Boolean(appointments?.numerator !== undefined));
    check('daily series present', (dashboard.data.daily ?? []).length > 0);
    check('branch breakdown present', (dashboard.data.branches ?? []).length > 0);

    const branchId = dashboard.data.branches[0].grp;
    const scoped = await api(`/dashboard/summary?branch=${branchId}`);
    const scopedTotal = scoped.data.kpis.find((kpi: any) => kpi.key === 'appointments')?.value;
    const networkTotal = appointments?.value;
    check(
      'branch filter recalculates KPIs',
      scoped.data.filters.branch === branchId && scopedTotal !== networkTotal,
      `${scopedTotal} vs ${networkTotal}`,
    );
  });

  await section('3. Appointments & risk', async () => {
    const list = await api('/appointments?scope=upcoming&risk=high&pageSize=5&sort=risk_desc');
    timings.push({ name: 'GET /appointments', ms: list.ms });
    check('server-side pagination', Boolean(list.data.pagination?.total >= 0 && list.data.pagination?.pages >= 1));
    check('high-risk filter returns future records', list.data.items.every((item: any) => item.status === 'scheduled'));
    const first = list.data.items[0];
    if (!first) {
      check('at least one high-risk appointment', false);
      return;
    }
    const risk = await api(`/appointments/${first.appointment_id}/risk`);
    timings.push({ name: 'GET /appointments/{id}/risk', ms: risk.ms });
    check('probability within [0,1]', risk.data.probability >= 0 && risk.data.probability <= 1);
    check('risk category present', ['low', 'medium', 'high'].includes(risk.data.level));
    check('at least two explaining factors', (risk.data.factors ?? []).length >= 2);
    check('model version exposed', typeof risk.data.model_version === 'string');
    check('inference latency reported', typeof risk.data.inference_ms === 'number');
  });

  await section('4. Seven-day forecast', async () => {
    const forecast = await api('/forecasts/demand');
    timings.push({ name: 'GET /forecasts/demand', ms: forecast.ms });
    check('forecast responds < 10 s', forecast.ms < 10_000, `${forecast.ms} ms`);
    check('exactly 7 days', forecast.data.forecast.length === 7);
    check('history and forecast are separated', forecast.data.history.length > 0 && forecast.data.forecast.length > 0);
    check('baseline comparison present', Boolean(forecast.data.metrics?.baseline));
    check('model beats baseline', forecast.data.meta.beats_baseline === true);
    check('Sunday is closed', forecast.data.forecast.some((point: any) => point.free_slots === 0));
  });

  await section('5. Capacity', async () => {
    const capacity = await api('/capacity');
    timings.push({ name: 'GET /capacity', ms: capacity.ms });
    check('heatmap cells present', (capacity.data.heatmap ?? []).length > 50);
    check('free slots listed', (capacity.data.free_windows ?? []).length > 0);
    check('utilization has numerator and denominator', capacity.data.summary.available_minutes > 0);
  });

  await section('6. Recommendation engine (no mutation before approval)', async () => {
    const before = await api('/recommendations?status=all');
    const capacityBefore = await api('/capacity');
    const generated = await api('/recommendations/generate', { method: 'POST', body: { limit: 4 } });
    timings.push({ name: 'POST /recommendations/generate', ms: generated.ms });
    check('generation responds < 10 s', generated.ms < 10_000, `${generated.ms} ms`);
    check('proposals created or already pending', generated.status === 200 || generated.status === 201, `HTTP ${generated.status}`);

    const after = await api('/recommendations?status=all');
    const capacityAfter = await api('/capacity');
    check(
      'no appointment is created by generation',
      before.data.counts.accepted === after.data.counts.accepted,
      `accepted ${before.data.counts.accepted} → ${after.data.counts.accepted}`,
    );
    check(
      'slot availability unchanged by generation',
      capacityBefore.data.summary.free_slots === capacityAfter.data.summary.free_slots,
    );

    const pending = after.data.items.filter((item: any) => item.status === 'pending');
    check('pending proposals available', pending.length > 0, `${pending.length}`);
    const item = pending[0];
    const checksMap = Object.fromEntries(item.constraints_checked.map((check: any) => [check.code, check.passed]));
    for (const code of [
      'specialty_match',
      'branch_match',
      'in_future',
      'duration_fits',
      'within_shift',
      'no_doctor_conflict',
      'no_room_conflict',
    ]) {
      check(`constraint ${code}`, checksMap[code] === true);
    }

    const accept = await api(`/recommendations/${item.id}/decision`, {
      method: 'POST',
      body: { action: 'accept', reason_code: 'confirmed_by_phone', reason: 'e2e: пациент подтвердил' },
    });
    check('human approval creates the appointment', accept.status === 200 && Boolean(accept.data.appointment_id));
    check('approval returns audit event id', typeof accept.data.audit_event_id === 'string');

    const repeat = await api(`/recommendations/${item.id}/decision`, {
      method: 'POST',
      body: { action: 'accept', reason_code: 'confirmed_by_phone' },
    });
    check('double decision is rejected (409)', repeat.status === 409, `HTTP ${repeat.status}`);

    const forbidden = await api(`/recommendations/${pending[1]?.id ?? item.id}/decision`, {
      method: 'POST',
      role: 'tech_admin',
      body: { action: 'reject', reason_code: 'unreachable' },
    });
    check('RBAC blocks a role without the permission (403)', forbidden.status === 403, `HTTP ${forbidden.status}`);

    const audit = await api('/audit?limit=50');
    check(
      'audit log contains the approval',
      audit.data.items.some((event: any) => event.id === accept.data.audit_event_id),
    );
  });

  await section('7. Graceful degradation of ML', async () => {
    const off = await api('/admin/ml', { method: 'POST', role: 'tech_admin', body: { enabled: false } });
    check('ML can be disabled by tech_admin', off.status === 200);
    const riskOff = await api('/appointments?scope=upcoming&pageSize=1');
    const id = riskOff.data.items[0]?.appointment_id;
    if (id) {
      const degraded = await api(`/appointments/${id}/risk`);
      check('risk endpoint answers 200 with a friendly degradation flag', degraded.status === 200 && degraded.data.available === false);
      check('no fabricated probability', degraded.data.probability === null);
      check('degradation reason is machine-readable', degraded.data.reason === 'ml_disabled', String(degraded.data.reason));
    }
    const dashboard = await api('/dashboard/summary');
    check(
      'overview shows the "Прогноз недоступен" state',
      dashboard.data.risk_overview?.model_available === false,
    );
    const on = await api('/admin/ml', { method: 'POST', role: 'tech_admin', body: { enabled: true } });
    check('ML re-enabled', on.status === 200);
  });

  await section('8. Data quality & contract', async () => {
    const quality = await api('/data-quality');
    timings.push({ name: 'GET /data-quality', ms: quality.ms });
    check('no critical integrity failures', quality.data.summary.failed === 0, JSON.stringify(quality.data.summary));
    const spec = await api('/openapi.json');
    const pathCount = Object.keys(spec.data.paths ?? {}).length;
    check('OpenAPI document available', spec.status === 200 && pathCount >= 24, `${pathCount} paths`);
    const bad = await fetch(`${BASE}/api/v1/appointments?page=0`);
    const badBody = await bad.json();
    check(
      'unified error envelope',
      bad.status === 400 && typeof badBody?.error?.code === 'string' && typeof badBody?.error?.message === 'string',
    );
    check('OpenAPI documents the bulk export', Boolean(spec.data.paths?.['/export']));
  });

  await section('9. Bulk CSV export', async () => {
    const exportStarted = performance.now();
    const response = await fetch(`${BASE}/api/v1/export?entity=appointments&from=2026-12-01&to=2026-12-07`);
    // `response.text()` по спецификации съедает BOM, поэтому проверяем первые байты отдельно.
    const bytes = new Uint8Array(await response.clone().arrayBuffer()).slice(0, 3);
    const body = await response.text();
    timings.push({ name: 'GET /export (CSV)', ms: Math.round(performance.now() - exportStarted) });
    check('CSV export answers 200', response.status === 200, `HTTP ${response.status}`);
    check(
      'CSV is served as a downloadable file',
      (response.headers.get('content-type') ?? '').includes('text/csv') &&
        (response.headers.get('content-disposition') ?? '').includes('attachment'),
    );
    check(
      'CSV starts with a UTF-8 BOM and a semicolon-separated header',
      bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf && body.split('\r\n')[0].includes(';'),
    );
    const rows = Number(response.headers.get('x-export-rows') ?? 0);
    check('export covers the whole slice, not one page', rows > 200, `rows=${rows}`);
    check(
      'CSV contains Russian column labels',
      body.split('\r\n')[0].includes('Пациент') && body.split('\r\n')[0].includes('Филиал'),
    );
    const unknown = await fetch(`${BASE}/api/v1/export?entity=unknown`);
    const unknownBody = await unknown.json();
    check(
      'unknown export entity is a documented 400',
      unknown.status === 400 && unknownBody?.error?.code === 'validation_error',
    );
  });


  await section('10. Search, simulator and weekly report', async () => {
    // --- единый поиск (питает палитру ⌘K) ------------------------------------------------
    const search = await api('/search?q=APT-0140');
    timings.push({ name: 'GET /search', ms: search.ms });
    check('search responds < 1 s', search.ms < 1_000, `${search.ms} ms`);
    check('search finds an appointment by id', search.data.total >= 1, `total=${search.data.total}`);
    const searchItems = (search.data.groups ?? []).flatMap((group: any) => group.items ?? []);
    check('search results carry ready-to-use links', searchItems.length > 0 && searchItems.every((item: any) => String(item.href).startsWith('/')));
    const quick = await api('/search?q=');
    check('empty query returns quick navigation', (quick.data.groups ?? []).length >= 2 && quick.data.total >= 8, `total=${quick.data.total}`);

    // --- симулятор сценариев -------------------------------------------------------------
    const before = await api('/appointments?page=1&page_size=1');
    const baseline = await postApi('/simulate', {});
    timings.push({ name: 'POST /simulate (baseline)', ms: baseline.ms });
    check('simulator answers < 2 s', baseline.ms < 2_000, `${baseline.ms} ms`);
    const base = baseline.data.baseline ?? {};
    check(
      'baseline splits scored appointments into attended and no-show',
      Math.abs((base.expected_attended ?? 0) + (base.expected_no_show ?? 0) - (baseline.data.population?.future_appointments ?? 0)) < 0.5,
    );
    check('baseline covers the 7-day horizon', (baseline.data.days ?? []).length === 7, `${(baseline.data.days ?? []).length} days`);

    const scenario = await postApi('/simulate', { reminders_pct: 60, target: 'high_risk' });
    check(
      'raising reminder coverage increases expected attendance',
      (scenario.data.delta?.attended_visits ?? 0) > 0,
      String(scenario.data.delta?.attended_visits),
    );
    check('scenario frees doctor minutes', (scenario.data.delta?.saved_minutes ?? 0) > 0, String(scenario.data.delta?.saved_minutes));
    check('scenario serves the waitlist', scenario.data.scenario?.waitlist_served > 0, String(scenario.data.scenario?.waitlist_served));
    check(
      'scenario reports overload honestly',
      typeof scenario.data.scenario?.overload_days === 'number' && scenario.data.scenario?.overload_days >= 0,
    );
    const after = await api('/appointments?page=1&page_size=1');
    check(
      'simulation is read-only (dataset unchanged)',
      before.data.pagination?.total === after.data.pagination?.total,
      `${before.data.pagination?.total} -> ${after.data.pagination?.total}`,
    );
    const invalid = await fetch(`${BASE}/api/v1/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reminders_pct: 900 }),
    });
    const invalidBody = await invalid.json();
    check(
      'out-of-range scenario input is a documented 400',
      invalid.status === 400 && invalidBody?.error?.code === 'validation_error',
    );

    // --- недельный отчёт ----------------------------------------------------------------
    const dash = await api('/dashboard/summary');
    const report = await api('/report/weekly');
    timings.push({ name: 'GET /report/weekly', ms: report.ms });
    check('weekly report responds < 3 s', report.ms < 3_000, `${report.ms} ms`);
    check('report has four headline metrics', (report.data.headline ?? []).length === 4);
    check(
      'report numbers match the dashboard',
      report.data.week?.appointments === dash.data.kpis?.find((k: any) => k.key === 'appointments')?.numerator,
      `${report.data.week?.appointments} vs ${dash.data.kpis?.find((k: any) => k.key === 'appointments')?.numerator}`,
    );
    check('report lists next-week actions', (report.data.actions ?? []).length >= 1);
    check('report states its data sources', (report.data.sources ?? []).length >= 3);
    check('report carries the model passport', typeof report.data.model?.version === 'string');
    const spec = await api('/openapi.json');
    check(
      'OpenAPI documents the new endpoints',
      ['/search', '/simulate', '/report/weekly', '/plan/capacity'].every((path) => Boolean(spec.data.paths?.[path])),
    );

    // --- коридор прироста в симуляторе ---------------------------------------------------
    const interval = scenario.data.delta?.interval;
    check('simulator reports a P10–P90 corridor', Boolean(interval), JSON.stringify(interval ?? null));
    check(
      'corridor is ordered and non-negative',
      Boolean(interval) && interval.p10 >= 0 && interval.p10 <= interval.p50 && interval.p50 <= interval.p90,
    );
    check(
      'corridor centre matches the point estimate',
      Boolean(interval) && Math.abs(Number(interval.mean) - Number(scenario.data.delta?.attended_visits)) <= 3,
      `${interval?.mean} vs ${scenario.data.delta?.attended_visits}`,
    );
    const zero = await postApi('/simulate', {});
    check('no reminders means exactly zero gain', zero.data.delta?.interval?.p90 === 0 && zero.data.delta?.saved_minutes === 0);

    // --- план смен -----------------------------------------------------------------------
    const forecastNow = await api('/forecasts/demand');
    const plan = await api('/plan/capacity');
    timings.push({ name: 'GET /plan/capacity', ms: plan.ms });
    check('shift plan responds < 3 s', plan.ms < 3_000, `${plan.ms} ms`);
    check('shift plan covers exactly 7 days', (plan.data.days ?? []).length === 7);
    check('every day has a status and no negative deficit', (plan.data.days ?? []).every((day: any) => ['ok', 'tight', 'deficit'].includes(day.status) && day.slot_gap >= 0));
    check(
      'plan totals equal the sum of its days',
      plan.data.summary?.slots_needed === (plan.data.days ?? []).reduce((sum: number, day: any) => sum + day.slot_gap, 0),
    );
    check(
      'plan visits match the demand forecast',
      Math.abs((plan.data.summary?.demand_visits ?? 0) - (forecastNow.data.totals?.forecast ?? 0)) <= 10,
      `${plan.data.summary?.demand_visits} vs ${forecastNow.data.totals?.forecast}`,
    );
    check('plan names its assumptions', (plan.data.assumptions ?? []).length >= 3);
    const badPlan = await fetch(`${BASE}/api/v1/plan/capacity?days=14`);
    const badPlanBody = await badPlan.json();
    check('unsupported plan horizon is a documented 400', badPlan.status === 400 && badPlanBody?.error?.code === 'validation_error');
  });

  await section('11. Production contour: headers, request ids, service passport', async () => {
    const page = await fetch(`${BASE}/`);
    check('pages answer 200', page.status === 200, `HTTP ${page.status}`);
    check('every response carries x-request-id', Boolean(page.headers.get('x-request-id')));
    check('security headers are set', page.headers.get('x-content-type-options') === 'nosniff' && page.headers.get('referrer-policy') === 'strict-origin-when-cross-origin');
    check('permissions policy disables devices', (page.headers.get('permissions-policy') ?? '').includes('camera=()'));

    const pageAgain = await fetch(`${BASE}/appointments`);
    check('request ids are unique per request', pageAgain.headers.get('x-request-id') !== page.headers.get('x-request-id'));

    const postRaw = () =>
      fetch(`${BASE}/api/v1/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
    const firstWrite = await postRaw();
    const secondWrite = await postRaw();
    const firstRemaining = Number(firstWrite.headers.get('x-ratelimit-remaining'));
    const secondRemaining = Number(secondWrite.headers.get('x-ratelimit-remaining'));
    check(
      'mutations expose rate-limit headers',
      firstWrite.headers.get('x-ratelimit-limit') === '30' && Number.isFinite(firstRemaining),
      `${firstRemaining}/${secondRemaining}`,
    );
    check('each mutation consumes exactly one token', secondRemaining === firstRemaining - 1, `${firstRemaining} -> ${secondRemaining}`);

    const meta = await api('/meta');
    const spec = await api('/openapi.json');
    check(
      'service passport matches the OpenAPI document',
      meta.data.service?.documented_paths === Object.keys(spec.data.paths ?? {}).length,
      `${meta.data.service?.documented_paths} vs ${Object.keys(spec.data.paths ?? {}).length}`,
    );
    check('service passport lists four demo roles', (meta.data.roles ?? []).length === 4);
    check('service passport declares languages and read-only routes', (meta.data.service?.languages ?? []).includes('ru') && (meta.data.service?.read_only_routes ?? []).includes('/simulate'));
  });

  console.log('\nLatency:');
  for (const timing of timings) console.log(`  ${timing.name.padEnd(34)} ${String(timing.ms).padStart(6)} ms`);

  console.log(
    `\n${failed === 0 ? green('PASS') : red('FAIL')} · ${passed} checks passed, ${failed} failed`,
  );
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(red(`e2e crashed: ${error?.stack ?? error}`));
  process.exit(1);
});
