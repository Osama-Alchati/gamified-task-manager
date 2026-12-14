import { NextResponse } from 'next/server';
import { getQuestRepository } from '@/lib/server/world-repository';
import {
  ensureDynamicRequest,
  handleRouteError,
  requireAuthUser,
} from '@/app/api/_lib/route-helpers';

export async function GET(request: Request) {
  await ensureDynamicRequest();

  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  try {
    const repo = await getQuestRepository();
    const activity = await repo.getActivity(auth.user);
    return NextResponse.json(activity, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
