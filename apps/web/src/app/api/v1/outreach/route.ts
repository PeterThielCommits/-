import { ApiError, ok, requirePermission, resolveRole, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { parseFilters } from '@/core/filters';
import {
  completeOutreachTask,
  createOutreachTasks,
  getOutreachList,
  listOutreachTasks,
  OutreachTaskError,
} from '@/core/outreach';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/outreach?branch=&specialty=&limit= — prioritised call list with expected effect. */
export const GET = route(async (request) => {
  const url = new URL(request.url);
  const ctx = await getClinicContext();
  const filters = parseFilters(url.searchParams, ctx);
  const [list, tasks] = await Promise.all([
    getOutreachList(
      filters,
      {
        limit: Number(url.searchParams.get('limit') ?? 25),
        onlyUnconfirmed: url.searchParams.get('unconfirmed') === 'true',
      },
      ctx,
    ),
    listOutreachTasks(ctx),
  ]);
  return ok({ ...list, tasks });
});

const bodySchema = z.object({ appointment_ids: z.array(z.string().min(3)).min(1).max(100) });

/** POST /api/v1/outreach — creates call tasks (audited). */
export const POST = route(async (request) => {
  const role = resolveRole(request);
  requirePermission(role, 'outreach.create');
  const ctx = await getClinicContext();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError('invalid_body', 'Требуется JSON { appointment_ids: string[] }', 422);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError('invalid_body', 'Некорректный список записей', 422, parsed.error.flatten());
  }
  const result = await createOutreachTasks(parsed.data.appointment_ids, role, ctx);
  return ok(result, 201);
});

const patchSchema = z.object({
  task_id: z.string().min(3),
  status: z.enum(['done', 'skipped']),
  outcome: z.enum(['confirmed', 'no_answer', 'refused']).optional(),
  note: z.string().max(400).optional(),
});

/** PATCH /api/v1/outreach — closes a call task with the real outcome (audited). */
export const PATCH = route(async (request) => {
  const role = resolveRole(request);
  requirePermission(role, 'outreach.create');
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError('invalid_body', 'Требуется JSON { task_id, status }', 422);
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError('invalid_body', 'Некорректные данные задачи', 422, parsed.error.flatten());
  }
  try {
    return ok(await completeOutreachTask(parsed.data, role));
  } catch (error) {
    if (error instanceof OutreachTaskError) {
      throw new ApiError(error.code, error.message, error.status);
    }
    throw error;
  }
});
