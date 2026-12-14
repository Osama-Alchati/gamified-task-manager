import { NextResponse } from 'next/server';
import { getQuestRepository } from '@/lib/server/world-repository';
import {
  handleRouteError,
  parseJsonBody,
  requireAuthUser,
  validationErrorResponse,
} from '@/app/api/_lib/route-helpers';

export async function PATCH(request: Request) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const { cur, sound } = body.data;
  if (cur !== undefined && (typeof cur !== 'string' || cur.trim().length === 0)) {
    return validationErrorResponse('cur must be a non-empty string');
  }
  if (sound !== undefined && typeof sound !== 'boolean') {
    return validationErrorResponse('sound must be a boolean');
  }

  try {
    const repo = await getQuestRepository();
    const prefs = await repo.updatePreferences(auth.user, {
      cur: cur as string | undefined,
      sound: sound as boolean | undefined,
    });
    return NextResponse.json(prefs, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
