import { NextResponse } from 'next/server';
import type { Theme } from '@/lib/questline/engine';
import { getQuestRepository, type UpdateWorldInput } from '@/lib/server/world-repository';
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
  context: { params: Promise<{ worldId: string }> },
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { worldId } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const tz = parseTzOffsetFromBodyAndQuery(body.data, request);
  if (!tz.ok) return tz.response;

  const { name, theme, isArchived } = body.data;
  if (name !== undefined && typeof name !== 'string') {
    return validationErrorResponse('World name must be a string');
  }
  if (theme !== undefined && typeof theme !== 'string') {
    return validationErrorResponse('Theme must be forest, desert, or space');
  }
  if (isArchived !== undefined && typeof isArchived !== 'boolean') {
    return validationErrorResponse('isArchived must be a boolean');
  }

  const input: UpdateWorldInput = {};
  if (name !== undefined) input.name = name;
  if (theme !== undefined) input.theme = theme as Theme;
  if (isArchived !== undefined) input.isArchived = isArchived;

  try {
    const repo = await getQuestRepository();
    const updated = await repo.updateWorld(auth.user, worldId, input, tz.value);
    return NextResponse.json(updated, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ worldId: string }> },
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { worldId } = await context.params;
  const tz = parseTzOffsetQuery(request);
  if (!tz.ok) return tz.response;

  try {
    const repo = await getQuestRepository();
    const deleted = await repo.deleteWorld(auth.user, worldId, tz.value);
    return NextResponse.json(deleted, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
