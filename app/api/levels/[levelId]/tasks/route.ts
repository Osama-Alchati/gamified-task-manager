import { NextResponse } from 'next/server';
import type { Priority, TaskType } from '@/lib/questline/engine';
import { getQuestRepository, type CreateTaskInput } from '@/lib/server/world-repository';
import {
  handleRouteError,
  parseJsonBody,
  parseTzOffsetFromBodyAndQuery,
  requireAuthUser,
  validationErrorResponse,
} from '@/app/api/_lib/route-helpers';

export async function POST(
  request: Request,
  context: { params: Promise<{ levelId: string }> },
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { levelId } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const tz = parseTzOffsetFromBodyAndQuery(body.data, request);
  if (!tz.ok) return tz.response;

  const { title, type, p, due, est, note } = body.data;
  if (typeof title !== 'string') {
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

  const input: CreateTaskInput = { title };
  if (type !== undefined) input.type = type as TaskType;
  if (p !== undefined) input.p = p as Priority;
  if (due !== undefined) input.due = due;
  if (est !== undefined) input.est = est;
  if (note !== undefined) input.note = note;

  try {
    const repo = await getQuestRepository();
    const created = await repo.createTask(auth.user, levelId, input, tz.value);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
