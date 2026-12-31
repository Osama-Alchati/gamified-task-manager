import { NextResponse } from 'next/server';
import { getConfiguredOAuthProviders } from '@/auth';
import { ensureDynamicRequest } from '@/app/api/_lib/route-helpers';
import { getSessionUser, isAuthConfigured } from '@/lib/auth';
import type { AuthSessionInfo } from '@/lib/questline/types';

export async function GET(request: Request) {
  await ensureDynamicRequest();
  const authConfigured = isAuthConfigured();
  const providers = getConfiguredOAuthProviders();
  const user = await getSessionUser(request);

  if (!authConfigured) {
    const payload: AuthSessionInfo = {
      authenticated: false,
      mode: 'demo',
      user,
      providers,
      authConfigured: false,
    };
    return NextResponse.json(payload);
  }

  if (user && (user.mode === 'oauth' || user.mode === 'hmac')) {
    const payload: AuthSessionInfo = {
      authenticated: true,
      mode: user.mode,
      user,
      providers,
      authConfigured: true,
    };
    return NextResponse.json(payload);
  }

  const payload: AuthSessionInfo = {
    authenticated: false,
    mode: 'guest',
    user: null,
    providers,
    authConfigured: true,
  };
  return NextResponse.json(payload);
}
