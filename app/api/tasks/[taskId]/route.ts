import { NextResponse } from 'next/server';
import type { Priority, TaskType } from '@/lib/questline/engine';
import { getQuestRepository, type UpdateTaskInput } from '@/lib/server/world-repository';
import {
  handleRouteError,
  parseJsonBody,
  parseTzOffsetFromBodyAndQuery,
  parseTzOffsetQuery,
  requireAuthUser,
  validationErrorResponse,
} from '@/app/api/_lib/route-helpers';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ taskId: string }> },
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { taskId } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const tz = parseTzOffsetFromBodyAndQuery(body.data, request);
  if (!tz.ok) return tz.response;

  const { toggle, t, type, p, due, est, note, open } = body.data;
  if (toggle !== undefined && typeof toggle !== 'boolean') {
    return validationErrorResponse('toggle must be a boolean');
  }

  if (toggle === true) {
    try {
      const repo = await getQuestRepository();
      const toggled = await repo.toggleTask(auth.user, taskId, tz.value);
      return NextResponse.json(toggled, { status: 200 });
    } catch (err) {
      return handleRouteError(err);
    }
  }

  if (t !== undefined && typeof t !== 'string') {
    return validationErrorResponse('Task title must be a string');
  }
  if (type !== undefined && typeof type !== 'string') {
    return validationErrorResponse('Invalid task type');
  }
  if (p !== undefined && typeof p !== 'string') {
    return validationErrorResponse('Invalid task priority');
  }
  if (due !== undefined && typeof due !== 'string') {
    return validationErrorResponse('due must be empty or YYYY-MM-DD');
  }
  if (est !== undefined && est !== null && (typeof est !== 'number' || !Number.isFinite(est))) {
    return validationErrorResponse('Estimate must be null or a non-negative integer');
  }
  if (note !== undefined && typeof note !== 'string') {
    return validationErrorResponse('note must be a string');
  }
  if (open !== undefined && typeof open !== 'boolean') {
    return validationErrorResponse('open must be a boolean');
  }

  const input: UpdateTaskInput = {};
  if (t !== undefined) input.t = t;
  if (type !== undefined) input.type = type as TaskType;
  if (p !== undefined) input.p = p as Priority;
  if (due !== undefined) input.due = due;
  if (est !== undefined) input.est = est;
  if (note !== undefined) input.note = note;
  if (open !== undefined) input.open = open;

  try {
    const repo = await getQuestRepository();
    const updated = await repo.updateTask(auth.user, taskId, input, tz.value);
    return NextResponse.json(updated, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ taskId: string }> },
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { taskId } = await context.params;
  const tz = parseTzOffsetQuery(request);
  if (!tz.ok) return tz.response;

  try {
    const repo = await getQuestRepository();
    const deleted = await repo.deleteTask(auth.user, taskId, tz.value);
    return NextResponse.json(deleted, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
