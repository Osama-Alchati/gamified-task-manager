import { NextResponse } from 'next/server';
import { getQuestRepository } from '@/lib/server/world-repository';
import {
  handleRouteError,
  parseOptionalJsonBody,
  parseTzOffsetFromBodyAndQuery,
  requireAuthUser,
} from '@/app/api/_lib/route-helpers';

export async function POST(request: Request) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const body = await parseOptionalJsonBody(request);
  if (!body.ok) return body.response;

  const tz = parseTzOffsetFromBodyAndQuery(body.data, request);
  if (!tz.ok) return tz.response;

  try {
    const repo = await getQuestRepository();
    const state = await repo.resetState(auth.user, tz.value);
    return NextResponse.json(state, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
