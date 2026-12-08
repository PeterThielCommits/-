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
// Each section behaves as its own client: the platform rate-limits mutations per client and
// route family (30/min), and one long scenario must not starve the next one.
let currentClient = 'e2e-start';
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
      'x-forwarded-for': currentClient,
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
    headers: { 'content-type': 'application/json', 'x-forwarded-for': currentClient },
    body: JSON.stringify(body),
  });
  const json = await response.json();
  if (!response.ok) throw new Error(`POST ${path} -> HTTP ${response.status}: ${JSON.stringify(json).slice(0, 300)}`);
  return { data: json.data ?? json, ms: Math.round(performance.now() - started), status: response.status };
}

async function section(name: string, run: () => Promise<void>) {
  currentClient = `e2e-s${name.split('.')[0]}`;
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

    // --- what-if модель мощности ------------------------------------------------------------
    const wiBase = await postApi('/simulate/whatif', {});
    check('what-if baseline: BEFORE equals AFTER', wiBase.data.before?.completed_visits === wiBase.data.after?.completed_visits);
    const wi = await postApi('/simulate/whatif', { appointments_pct: 50, recovery_pct: 50, price_per_visit: 10000 });
    check(
      'what-if: demand growth never exceeds capacity (no overbooking)',
      wi.data.after.scheduled_visits <= wi.data.after.demand_visits && wi.data.after.planned_utilization <= 1,
    );
    check('what-if returns assumptions', (wi.data.assumptions ?? []).length > 0);
    const wiBad = await fetch(`${BASE}/api/v1/simulate/whatif`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ work_time_pct: 500 }),
    });
    check('what-if out-of-range input is a 400', wiBad.status === 400);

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


  await section('12. Patient channel, slot recovery, consent, concurrency, unmet demand', async () => {
    const kpiOf = async (key: string) => {
      const dash = await api('/dashboard/summary');
      return Number((dash.data.kpis ?? []).find((k: any) => k.key === key)?.value ?? NaN);
    };
    const recoveredBefore = await kpiOf('recovered_slots');
    const dash0 = await api('/dashboard/summary');
    const keys = (dash0.data.kpis ?? []).map((k: any) => k.key);
    check('all 11 required KPI keys present', ['appointments', 'completed', 'cancellation_rate', 'no_show_rate', 'doctor_utilization', 'actual_utilization', 'room_utilization', 'slot_fill_rate', 'unmet_demand', 'recovered_slots', 'waitlist_conversion'].every((k) => keys.includes(k)), keys.join(','));
    const unmetKpi = (dash0.data.kpis ?? []).find((k: any) => k.key === 'room_utilization');
    check('every KPI explains numerator, denominator, period and source', (dash0.data.kpis ?? []).every((k: any) => k.formula && k.period_from && k.period_to && 'numerator' in k && 'denominator' in k), `${(dash0.data.kpis ?? []).length} KPIs`);
    check('room utilisation has a real denominator', Number(unmetKpi?.denominator) > 0, String(unmetKpi?.denominator));

    // ---- find a patient whose booked visit could be matched by someone on the waitlist ----
    const wl = await api('/waitlist');
    const active = new Set<string>((wl.data.items ?? []).filter((w: any) => w.status === 'active').map((w: any) => `${w.branch_id}|${w.specialty}`));
    const list = await api('/appointments?scope=upcoming&pageSize=200&sort=start_asc');
    let target: any = null;
    for (const item of list.data.items ?? []) {
      if (item.status !== 'scheduled') continue;
      if (!active.has(`${item.branch_id}|${item.specialty}`)) continue;
      const view = await api(`/patient/${item.patient_ref}`);
      const found = (view.data.appointments ?? []).find((a: any) => a.appointment_id === item.appointment_id && !a.pending_request);
      if (found) {
        target = { ref: item.patient_ref, id: item.appointment_id };
        break;
      }
    }
    check('found a patient visit with a compatible waitlist candidate', Boolean(target), target ? `${target.ref} ${target.id}` : 'none');
    if (!target) return;

    const conf1 = await api(`/patient/appointments/${target.id}/confirm`, { method: 'POST', body: { patient_ref: target.ref }, role: null });
    const conf2 = await api(`/patient/appointments/${target.id}/confirm`, { method: 'POST', body: { patient_ref: target.ref }, role: null });
    check('visit confirmation is idempotent (second tap is a no-op)', conf1.status === 200 && conf2.status === 200 && conf2.data.already_confirmed === true);
    const stranger = await api(`/patient/appointments/${target.id}/confirm`, { method: 'POST', body: { patient_ref: 'PAT-00001' }, role: null });
    check("another patient cannot touch someone else's visit (404, no existence leak)", stranger.status === 404 || target.ref === 'PAT-00001', String(stranger.status));
    const badRef = await api('/patient/NOT-A-CODE', { role: null });
    check('malformed patient code is rejected (422)', badRef.status === 422, String(badRef.status));
    const ghost = await api('/patient/PAT-99999', { role: null });
    check('unknown patient is 404', ghost.status === 404, String(ghost.status));

    const req = await api(`/patient/appointments/${target.id}/request`, { method: 'POST', body: { patient_ref: target.ref, type: 'cancel' }, role: null });
    check('cancel request is accepted as a request (201)', req.status === 201, String(req.status));
    const view = await api(`/patient/${target.ref}`);
    const stillThere = (view.data.appointments ?? []).find((a: any) => a.appointment_id === target.id);
    check('a request alone does not cancel the visit (silence/request ≠ cancellation)', stillThere?.status === 'scheduled' && Boolean(stillThere?.pending_request));
    const dupReq = await api(`/patient/appointments/${target.id}/request`, { method: 'POST', body: { patient_ref: target.ref, type: 'cancel' }, role: null });
    check('duplicate request is rejected (409)', dupReq.status === 409, String(dupReq.status));

    const denied = await api(`/patient-requests/${req.data.id}/decision`, { method: 'POST', body: { action: 'approve' }, role: 'tech_admin' });
    check('technical admin cannot approve patient requests (403)', denied.status === 403, String(denied.status));
    const approve = await api(`/patient-requests/${req.data.id}/decision`, { method: 'POST', body: { action: 'approve' } });
    check('staff approval cancels the visit and frees the slot', approve.status === 200 && Boolean(approve.data.slot_freed), approve.data?.message ?? '');
    const approveAgain = await api(`/patient-requests/${req.data.id}/decision`, { method: 'POST', body: { action: 'approve' } });
    check('second approval of the same request is rejected (409)', approveAgain.status === 409, String(approveAgain.status));
    const recId: string | null = approve.data?.recovery?.recommendation_id ?? null;
    check('freed slot automatically produced a pending proposal for a waitlist candidate', Boolean(recId), String(recId));

    if (recId) {
      const pending = await api('/recommendations?status=pending&limit=100');
      const rec = (pending.data.items ?? pending.data ?? []).find((r: any) => r.id === recId);
      check('proposal is pending and carries no consent yet', rec?.status === 'pending' && rec?.patient_consent === null);
      const noConsent = await api(`/recommendations/${recId}/decision`, { method: 'POST', body: { action: 'accept', reason_code: 'matches_preference' } });
      check('staff cannot confirm without patient consent (409 consent_required)', noConsent.status === 409 && noConsent.raw?.error?.code === 'consent_required', noConsent.raw?.error?.code);
      const candidate = rec.candidate.patient_ref;
      const otherOffer = await api(`/patient/offers/${recId}`, { method: 'POST', body: { patient_ref: 'PAT-00001', answer: 'accept' }, role: null });
      check("a different patient cannot answer someone else's offer (404)", otherOffer.status === 404 || candidate === 'PAT-00001', String(otherOffer.status));
      const declined = await api(`/patient/offers/${recId}`, { method: 'POST', body: { patient_ref: candidate, answer: 'decline' }, role: null });
      check('patient refusal closes the proposal', declined.status === 200 && declined.data.patient_consent === 'declined');
      const afterDecline = await api(`/recommendations/${recId}/decision`, { method: 'POST', body: { action: 'accept', reason_code: 'confirmed_by_phone' } });
      check('declined proposal can no longer be confirmed (409)', afterDecline.status === 409, String(afterDecline.status));
    }

    // ---- consent + concurrent double confirmation ----
    const gen = await api('/recommendations/generate', { method: 'POST', body: { limit: 6 } });
    const batch: any[] = gen.data.items ?? [];
    check('generation creates proposals', gen.status === 200 && batch.length > 0, `${batch.length}`);
    const offered = (await api('/waitlist')).data.items.filter((w: any) => w.status === 'offered').length;
    check('waitlist "offered" entries exactly match pending proposals (no stuck entries)', offered === batch.length, `${offered} vs ${batch.length}`);
    const pick = batch[0];
    const consent = await api(`/patient/offers/${pick.id}`, { method: 'POST', body: { patient_ref: pick.candidate.patient_ref, answer: 'accept' }, role: null });
    check('patient accepts the offer (consent recorded, schedule unchanged)', consent.status === 200 && consent.data.patient_consent === 'accepted');
    const racers = await Promise.all(
      Array.from({ length: 4 }, () => api(`/recommendations/${pick.id}/decision`, { method: 'POST', body: { action: 'accept', reason_code: 'matches_preference' } })),
    );
    const wins = racers.filter((r) => r.status === 200).length;
    const losses = racers.filter((r) => r.status === 409).length;
    check('4 concurrent confirmations → exactly one wins, the rest get 409', wins === 1 && losses === 3, racers.map((r) => r.status).join(','));
    const winner = racers.find((r) => r.status === 200);
    const aptId = winner?.data?.appointment_id;
    const aptCheck = await api(`/appointments/${aptId}`);
    check('the created appointment exists with status scheduled', aptCheck.status === 200, String(aptCheck.status));
    const recoveredAfter = await kpiOf('recovered_slots');
    // The KPI counts rows created_by = 'recommendation': +1 (not +4) proves the race created exactly one appointment.
    check('race created exactly one appointment (Recovered Slots +1, not +4)', recoveredAfter === recoveredBefore + 1, `${recoveredBefore} -> ${recoveredAfter}`);

    // ---- expiry: a new batch expires old pending proposals and releases their candidates ----
    const stale = batch.find((r) => r.id !== pick.id);
    const gen2 = await api('/recommendations/generate', { method: 'POST', body: { limit: 6 } });
    check('second generation succeeds', gen2.status === 200);
    if (stale) {
      const lateConsent = await api(`/patient/offers/${stale.id}`, { method: 'POST', body: { patient_ref: stale.candidate.patient_ref, answer: 'accept' }, role: null });
      check('answering an expired offer is rejected (409)', lateConsent.status === 409, String(lateConsent.status));
      const lateAccept = await api(`/recommendations/${stale.id}/decision`, { method: 'POST', body: { action: 'accept', reason_code: 'confirmed_by_phone' } });
      check('confirming an expired proposal is rejected (409)', lateAccept.status === 409, String(lateAccept.status));
    }
    const offered2 = (await api('/waitlist')).data.items.filter((w: any) => w.status === 'offered').length;
    const pending2 = (gen2.data.items ?? []).length;
    check('after re-generation no waitlist entry is stuck in "offered"', offered2 === pending2, `${offered2} vs ${pending2}`);

    // ---- audit persistence ----
    const audit = await api('/audit?limit=100');
    const actions = new Set((audit.data.items ?? []).map((e: any) => e.action));
    check('audit journal recorded patient and staff steps', ['patient_confirm', 'patient_cancel_request', 'patient_request_approve', 'slot_recovery', 'patient_decline', 'patient_consent', 'accept', 'generate'].every((a) => actions.has(a)), [...actions].join(','));

    // ---- unmet demand ----
    const forbidden = await api('/unmet-demand', { method: 'POST', body: {}, role: 'tech_admin' });
    check('technical admin cannot register unmet demand (403)', forbidden.status === 403, String(forbidden.status));
    const bad = await api('/unmet-demand', { method: 'POST', body: { patient_ref: 'bad' } });
    check('invalid unmet-demand payload is 422 with field details', bad.status === 422 && Boolean(bad.raw?.error?.details), String(bad.status));
    const overview = await api('/unmet-demand');
    check('unmet-demand overview reports capacity vs process gaps and an honesty disclaimer', Boolean(overview.data.summary) && /нижняя граница/.test(overview.data.disclaimer), `open=${overview.data.summary?.open}`);
    const patients = await api('/patient/samples');
    const patientRef = patients.data.with_appointments[0].patient_ref;
    const today = list.raw?.meta?.demo_now?.slice(0, 10) ?? '2026-12-07';
    const payload = { patient_ref: patientRef, specialty: 'dermatology', branch_id: 'BR-ALM-01', preferred_period: 'any', preferred_from: today, preferred_to: today, required_duration_minutes: 30, reason_code: 'no_free_slot', accepts_alternative: true };
    const first = await api('/unmet-demand', { method: 'POST', body: payload });
    const dupe = await api('/unmet-demand', { method: 'POST', body: payload });
    const raced = await Promise.all([1, 2, 3].map(() => api('/unmet-demand', { method: 'POST', body: { ...payload, specialty: 'neurology' } })));
    check('unmet request registered (201) and exact duplicate rejected (409)', (first.status === 201 || first.status === 409) && dupe.status === 409, `${first.status}/${dupe.status}`);
    check('3 concurrent identical registrations → at most one is stored', raced.filter((r) => r.status === 201).length <= 1 && raced.every((r) => r.status === 201 || r.status === 409), raced.map((r) => r.status).join(','));
    const pastPeriod = await api('/unmet-demand', { method: 'POST', body: { ...payload, specialty: 'cardiology', preferred_from: '2020-01-01', preferred_to: '2020-01-02' } });
    check('a period entirely in the past is rejected (422)', pastPeriod.status === 422, String(pastPeriod.status));
    if (first.status === 201) {
      const convert = await api(`/unmet-demand/${first.data.id}/convert`, { method: 'POST' });
      const convertAgain = await api(`/unmet-demand/${first.data.id}/convert`, { method: 'POST' });
      check('open request converts into a waitlist entry, second conversion is 409', convert.status === 200 && Boolean(convert.data.entry_id) && convertAgain.status === 409, `${convert.status}/${convertAgain.status}`);
    }

    // ---- intelligence ----
    for (const mode of ['actual', 'planned', 'forecast']) {
      const heat = await api(`/intelligence/heatmap?mode=${mode}`);
      const cells = heat.data.cells ?? [];
      check(`heatmap (${mode}) covers 7×13 hours with consistent levels`, heat.status === 200 && cells.length === 91 && cells.every((c: any) => c.capacity_minutes >= 0 && c.load_minutes >= 0 && (c.capacity_minutes > 0 ? c.utilization !== null : c.utilization === null)), `${cells.length} cells`);
    }
    const badMode = await api('/intelligence/heatmap?mode=nonsense');
    check('unknown heatmap mode is 422', badMode.status === 422, String(badMode.status));
    const anomalies = await api('/intelligence/anomalies');
    check('every anomaly carries numeric justification', (anomalies.data.anomalies ?? []).every((a: any) => a.justification && a.baseline_n > 0 && Number.isFinite(a.value)), `${anomalies.data.total_anomalies}`);
    const assistant = await api('/intelligence/assistant');
    check('assistant items have problem, evidence, action, effect and constraints', (assistant.data.insights ?? []).length > 0 && assistant.data.insights.every((i: any) => i.problem && i.evidence.length && i.action.href && i.expected_effect && i.constraints), `${assistant.data.insights?.length}`);
    const emptyFilter = await api('/intelligence/anomalies?branch=BR-NOPE');
    check('unknown filter does not crash (graceful empty result)', emptyFilter.status === 200 || emptyFilter.status === 400 || emptyFilter.status === 422, String(emptyFilter.status));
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
