import { NextResponse } from 'next/server';
import { getQuestRepository, type UpdateLevelInput } from '@/lib/server/world-repository';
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
  context: { params: Promise<{ levelId: string }> },
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { levelId } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const tz = parseTzOffsetFromBodyAndQuery(body.data, request);
  if (!tz.ok) return tz.response;

  const { title, icon, xp, boss, x, y, toggleDepId } = body.data;
  if (title !== undefined && typeof title !== 'string') {
    return validationErrorResponse('Level title must be a string');
  }
  if (icon !== undefined && typeof icon !== 'string') {
    return validationErrorResponse('Level icon must be a string');
  }
  if (xp !== undefined && xp !== null && (typeof xp !== 'number' || !Number.isFinite(xp))) {
    return validationErrorResponse('XP bounty must be null or a finite number');
  }
  if (boss !== undefined && typeof boss !== 'boolean') {
    return validationErrorResponse('boss must be a boolean');
  }
  if (x !== undefined && (typeof x !== 'number' || !Number.isFinite(x))) {
    return validationErrorResponse('x must be a finite number');
  }
  if (y !== undefined && (typeof y !== 'number' || !Number.isFinite(y))) {
    return validationErrorResponse('y must be a finite number');
  }
  if (toggleDepId !== undefined && typeof toggleDepId !== 'string') {
    return validationErrorResponse('toggleDepId must be a string');
  }

  const input: UpdateLevelInput = {};
  if (title !== undefined) input.title = title;
  if (icon !== undefined) input.icon = icon;
  if (xp !== undefined) input.xp = xp;
  if (boss !== undefined) input.boss = boss;
  if (x !== undefined) input.x = x;
  if (y !== undefined) input.y = y;
  if (toggleDepId !== undefined) input.toggleDepId = toggleDepId;

  try {
    const repo = await getQuestRepository();
    const updated = await repo.updateLevel(auth.user, levelId, input, tz.value);
    return NextResponse.json(updated, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ levelId: string }> },
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { levelId } = await context.params;
  const tz = parseTzOffsetQuery(request);
  if (!tz.ok) return tz.response;

  try {
    const repo = await getQuestRepository();
    const deleted = await repo.deleteLevel(auth.user, levelId, tz.value);
    return NextResponse.json(deleted, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
