import { NextResponse } from 'next/server';
import { getQuestRepository } from '@/lib/server/world-repository';
import {
  ensureDynamicRequest,
  handleRouteError,
  parseTzOffsetQuery,
  requireAuthUser,
} from '@/app/api/_lib/route-helpers';

export async function GET(request: Request) {
  await ensureDynamicRequest();

  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const tz = parseTzOffsetQuery(request);
  if (!tz.ok) return tz.response;

  try {
    const repo = await getQuestRepository();
    const state = await repo.getState(auth.user, tz.value);
    return NextResponse.json(state, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
