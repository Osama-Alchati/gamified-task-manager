import { NextResponse } from 'next/server';
import { getQuestRepository, type CreateLevelInput } from '@/lib/server/world-repository';
import {
  handleRouteError,
  parseJsonBody,
  parseTzOffsetFromBodyAndQuery,
  requireAuthUser,
  validationErrorResponse,
} from '@/app/api/_lib/route-helpers';

export async function POST(
  request: Request,
  context: { params: Promise<{ worldId: string }> },
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { worldId } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const tz = parseTzOffsetFromBodyAndQuery(body.data, request);
  if (!tz.ok) return tz.response;

  const { parentId, title, icon, isBoss } = body.data;
  if (parentId !== undefined && (typeof parentId !== 'string' || parentId.trim().length === 0)) {
    return validationErrorResponse('parentId must be a non-empty string');
  }
  if (title !== undefined && typeof title !== 'string') {
    return validationErrorResponse('Level title must be a string');
  }
  if (icon !== undefined && typeof icon !== 'string') {
    return validationErrorResponse('Level icon must be a string');
  }
  if (isBoss !== undefined && typeof isBoss !== 'boolean') {
    return validationErrorResponse('isBoss must be a boolean');
  }

  const input: CreateLevelInput = {};
  if (parentId !== undefined) input.parentId = parentId;
  if (title !== undefined) input.title = title;
  if (icon !== undefined) input.icon = icon;
  if (isBoss !== undefined) input.isBoss = isBoss;

  try {
    const repo = await getQuestRepository();
    const created = await repo.createLevel(auth.user, worldId, input, tz.value);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
