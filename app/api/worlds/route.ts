import { NextResponse } from 'next/server';
import type { Theme } from '@/lib/questline/engine';
import type { TemplateId } from '@/lib/questline/types';
import { getQuestRepository } from '@/lib/server/world-repository';
import {
  ensureDynamicRequest,
  handleRouteError,
  parseJsonBody,
  parseTzOffsetFromBodyAndQuery,
  requireAuthUser,
  validationErrorResponse,
} from '@/app/api/_lib/route-helpers';

export async function GET(request: Request) {
  await ensureDynamicRequest();

  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  try {
    const repo = await getQuestRepository();
    const worlds = await repo.listWorlds(auth.user);
    return NextResponse.json({ worlds }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const tz = parseTzOffsetFromBodyAndQuery(body.data, request);
  if (!tz.ok) return tz.response;

  const { name, theme, templateId } = body.data;
  if (typeof name !== 'string') {
    return validationErrorResponse('World name must be a string');
  }
  if (typeof theme !== 'string') {
    return validationErrorResponse('Theme must be forest, desert, or space');
  }
  if (templateId !== undefined && typeof templateId !== 'string') {
    return validationErrorResponse('Invalid templateId');
  }

  try {
    const repo = await getQuestRepository();
    const created = await repo.createWorld(
      auth.user,
      {
        name,
        theme: theme as Theme,
        templateId: templateId as TemplateId | undefined,
      },
      tz.value,
    );
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
