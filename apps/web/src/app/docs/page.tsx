'use client';

import { useMemo, useState } from 'react';
import { useApi } from '@/lib/useApi';
import { apiGet, apiPatch, apiPost } from '@/lib/client';
import { PageHeader } from '@/components/page-header';
import { Badge, Button, Card, ErrorState, SectionCard, Skeleton, cn } from '@/components/ui';

interface Operation {
  method: 'get' | 'post' | 'patch';
  path: string;
  summary: string;
  tag: string;
  params: Array<{ name: string; in: 'query' | 'path' | 'header'; type: string; description?: string; example?: string }>;
  hasBody: boolean;
  bodyExample: string;
}

const EXAMPLE_BY_NAME: Record<string, string> = {
  branch: 'BR-ALM-01',
  specialty: 'therapy',
  from: '2026-12-01',
  to: '2026-12-07',
  page: '1',
  pageSize: '5',
  scope: 'upcoming',
  risk: 'high',
  sort: 'risk_desc',
  status: 'pending',
  limit: '5',
  id: 'APT-014997',
  action: 'accept',
  role: 'coordinator',
  group: 'branch',
  unconfirmed: 'false',
};

const BODY_EXAMPLES: Record<string, string> = {
  '/recommendations/generate': JSON.stringify({ limit: 5 }, null, 2),
  '/recommendations/{id}/decision': JSON.stringify(
    { action: 'accept', reason_code: 'confirmed_by_phone', reason: 'Пациент подтвердил время' },
    null,
    2,
  ),
  '/outreach': JSON.stringify({ appointment_ids: ['APT-014997'] }, null, 2),
  '/outreach#patch': JSON.stringify({ task_id: 'TSK-XXXX', status: 'done', outcome: 'confirmed' }, null, 2),
  '/admin/ml': JSON.stringify({ enabled: true }, null, 2),
  '/admin/seed': JSON.stringify({ force: false }, null, 2),
  '/recommendations/summary': '{}',
};

function buildOperations(spec: any): Operation[] {
  const operations: Operation[] = [];
  for (const [path, methods] of Object.entries<any>(spec.paths ?? {})) {
    for (const method of ['get', 'post', 'patch'] as const) {
      const operation = methods[method];
      if (!operation) continue;
      const params = (operation.parameters ?? []).map((param: any) => ({
        name: param.name,
        in: param.in,
        type: param.schema?.type ?? (param.schema?.enum ? 'enum' : 'string'),
        description: param.description,
        example: EXAMPLE_BY_NAME[param.name],
        required: Boolean(param.required),
        enum: param.schema?.enum,
      }));
      const bodySchema = operation.requestBody?.content?.['application/json']?.schema;
      const key = method === 'patch' ? `${path}#patch` : path;
      const bodyExample =
        BODY_EXAMPLES[key] ??
        (bodySchema ? JSON.stringify({}, null, 2) : '');
      operations.push({
        method,
        path,
        summary: operation.summary ?? '',
        tag: (operation.tags ?? ['system'])[0],
        params,
        hasBody: Boolean(operation.requestBody),
        bodyExample,
      });
    }
  }
  return operations;
}

export default function DocsPage() {
  const { data: spec, error, loading, refresh } = useApi<any>('/openapi.json');
  const [tag, setTag] = useState<string>('all');

  const operations = useMemo(() => (spec ? buildOperations(spec) : []), [spec]);
  const tags = useMemo(() => {
    const map = new Map<string, number>();
    for (const operation of operations) map.set(operation.tag, (map.get(operation.tag) ?? 0) + 1);
    return [...map.entries()];
  }, [operations]);

  const visible = tag === 'all' ? operations : operations.filter((operation) => operation.tag === tag);

  return (
    <div>
      <PageHeader
        title="API-контракт"
        description="Все эндпоинты /api/v1, единый формат ответа и ошибок, RBAC-заголовок для демонстрации ролей. Здесь же можно выполнить запрос."
        badge={<Badge tone="brand">OpenAPI 3.1</Badge>}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={refresh}>
              Обновить спецификацию
            </Button>
            <a
              href="/api/v1/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-soft hover:bg-slate-50"
            >
              openapi.json ↗
            </a>
          </>
        }
      />

      <div className="mb-3 grid gap-3 md:grid-cols-3">
        <Card className="card-pad">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">Формат успеха</p>
          <pre className="mt-1 overflow-x-auto rounded-md bg-slate-900 p-2 text-[10px] text-slate-100">
{`{ "data": { ... }, "meta": {
    "api_version": "v1",
    "demo_now": "2026-12-07T11:00:00+05:00",
    "dataset_version": "…",
    "ml_enabled": true } }`}
          </pre>
        </Card>
        <Card className="card-pad">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">Формат ошибки</p>
          <pre className="mt-1 overflow-x-auto rounded-md bg-slate-900 p-2 text-[10px] text-slate-100">
{`{ "error": {
    "code": "validation_error",
    "message": "Параметр page ≥ 1",
    "details": null } }`}
          </pre>
        </Card>
        <Card className="card-pad">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">RBAC для демо</p>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
            Заголовок <span className="font-mono">x-medflow-role</span>:{' '}
            <span className="font-mono text-[10px]">coordinator | branch_manager | ops_director | tech_admin</span>.
            Проверяется на мутациях. Без заголовка — координатор.
          </p>
          <p className="mt-1 text-[10px] text-ink-faint">SLA: дашборд ≤ 3 с, API P95 ≤ 1 с, прогноз/recommendations ≤ 10 с.</p>
        </Card>
      </div>

      {loading && !spec ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-16 w-full" />
          ))}
        </div>
      ) : error && !spec ? (
        <ErrorState message={error.message} code={error.code} onRetry={refresh} />
      ) : spec ? (
        <>
          <Card className="mb-3 flex flex-wrap gap-1 px-3 py-2">
            <button
              type="button"
              onClick={() => setTag('all')}
              className={cn(
                'rounded-md border px-2 py-1 text-[11px]',
                tag === 'all' ? 'border-brand-200 bg-brand-50 text-brand-800' : 'border-line text-ink-muted',
              )}
            >
              Все ({operations.length})
            </button>
            {tags.map(([name, count]) => (
              <button
                key={name}
                type="button"
                onClick={() => setTag(name)}
                className={cn(
                  'rounded-md border px-2 py-1 text-[11px]',
                  tag === name ? 'border-brand-200 bg-brand-50 text-brand-800' : 'border-line text-ink-muted',
                )}
              >
                {name} ({count})
              </button>
            ))}
            <span className="ml-auto self-center text-[10px] text-ink-faint">
              spec v{spec.info?.version} · {operations.length} операций
            </span>
          </Card>

          <div className="space-y-2">
            {visible.map((operation) => (
              <EndpointCard key={`${operation.method}-${operation.path}`} operation={operation} />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

function EndpointCard({ operation }: { operation: Operation }) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const param of operation.params) initial[param.name] = param.example ?? '';
    return initial;
  });
  const [body, setBody] = useState(operation.bodyExample || '{}');
  const [role, setRole] = useState('coordinator');
  const [result, setResult] = useState<{ status: number; ms: number; text: string } | null>(null);
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    const started = performance.now();
    try {
      let path = operation.path;
      const query: Record<string, string> = {};
      for (const param of operation.params) {
        const value = values[param.name];
        if (!value) continue;
        if (param.in === 'path') path = path.replace(`{${param.name}}`, value);
        if (param.in === 'query') query[param.name] = value;
      }
      let payload: unknown = undefined;
      if (operation.hasBody) {
        try {
          payload = body.trim() ? JSON.parse(body) : {};
        } catch {
          setResult({ status: 0, ms: 0, text: 'JSON в теле запроса некорректен' });
          setRunning(false);
          return;
        }
      }
      const headers = { 'x-medflow-role': role };
      const data =
        operation.method === 'get'
          ? await apiGet(path, query)
          : operation.method === 'patch'
            ? await apiPatch(path, payload)
            : await apiPost(path, payload);
      setResult({
        status: 200,
        ms: Math.round(performance.now() - started),
        text: JSON.stringify(data, null, 2).slice(0, 4000),
      });
      void headers;
    } catch (caught) {
      const error = caught as { status?: number; message?: string; code?: string };
      setResult({
        status: error.status ?? 0,
        ms: Math.round(performance.now() - started),
        text: JSON.stringify({ error: { code: error.code, message: error.message } }, null, 2),
      });
    } finally {
      setRunning(false);
    }
  };

  const methodTone =
    operation.method === 'get' ? 'info' : operation.method === 'post' ? 'success' : 'warning';

  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left hover:bg-slate-50/70"
      >
        <Badge tone={methodTone as 'info' | 'success' | 'warning'}>{operation.method.toUpperCase()}</Badge>
        <span className="font-mono text-[11px] font-medium text-ink">/api/v1{operation.path}</span>
        <span className="text-[11px] text-ink-muted">{operation.summary}</span>
        <span className="ml-auto text-[10px] text-ink-faint">{open ? '▴' : '▾'}</span>
      </button>

      {open ? (
        <div className="border-t border-line-soft px-3 py-2">
          {operation.params.length > 0 ? (
            <div className="mb-2">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Параметры</p>
              <div className="grid gap-2 md:grid-cols-2">
                {operation.params.map((param) => (
                  <label key={param.name} className="text-[10px] text-ink-muted">
                    <span className="font-mono text-[10px] text-ink-soft">{param.name}</span>
                    <span className="ml-1 text-ink-faint">({param.in})</span>
                    <input
                      value={values[param.name] ?? ''}
                      onChange={(event) => setValues((prev) => ({ ...prev, [param.name]: event.target.value }))}
                      placeholder={param.description ?? param.type}
                      className="mt-0.5 w-full rounded-md border border-line bg-surface px-2 py-1 font-mono text-[10px] text-ink"
                    />
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          {operation.hasBody ? (
            <div className="mb-2">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Тело запроса</p>
              <textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                rows={5}
                spellCheck={false}
                className="w-full rounded-md border border-line bg-slate-900 px-2 py-1.5 font-mono text-[10px] text-slate-100"
              />
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={role}
              onChange={(event) => setRole(event.target.value)}
              className="rounded-md border border-line bg-surface px-2 py-1 text-[10px] text-ink"
              aria-label="Демо-роль"
            >
              <option value="coordinator">coordinator</option>
              <option value="branch_manager">branch_manager</option>
              <option value="ops_director">ops_director</option>
              <option value="tech_admin">tech_admin</option>
            </select>
            <Button size="sm" variant="primary" onClick={run} loading={running}>
              Выполнить
            </Button>
            {result ? (
              <Badge tone={result.status >= 200 && result.status < 300 ? 'success' : 'danger'}>
                {result.status || 'error'} · {result.ms} мс
              </Badge>
            ) : null}
          </div>

          {result ? (
            <pre className="mt-2 max-h-72 overflow-auto thin-scroll rounded-md bg-slate-900 p-2 font-mono text-[10px] leading-relaxed text-slate-100">
              {result.text}
            </pre>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
