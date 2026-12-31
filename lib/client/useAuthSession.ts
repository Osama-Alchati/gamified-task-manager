'use client';

import { useQuery } from '@tanstack/react-query';
import type { AuthSessionInfo } from '@/lib/questline/types';

export const AUTH_SESSION_QUERY_KEY = ['auth-session'] as const;

async function fetchAuthSession(): Promise<AuthSessionInfo> {
  const res = await fetch('/api/auth/session-info', {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!res.ok) {
    return {
      authenticated: false,
      mode: 'guest',
      user: null,
      providers: { github: false, google: false },
      authConfigured: true,
    };
  }
  return (await res.json()) as AuthSessionInfo;
}

export function useAuthSession() {
  return useQuery<AuthSessionInfo>({
    queryKey: AUTH_SESSION_QUERY_KEY,
    queryFn: fetchAuthSession,
    staleTime: 60_000,
    retry: 1,
  });
}
