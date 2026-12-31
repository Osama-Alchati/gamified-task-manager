import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SessionUser } from '@/lib/questline/types';

export const SESSION_COOKIE_NAME = 'ql_session';

export const DEMO_USER: SessionUser = {
  id: 'demo-user',
  email: 'adventurer@questline.local',
  name: 'Demo Adventurer',
  mode: 'demo',
};

function getAuthSecret(): string | null {
  const secret = process.env.AUTH_SECRET?.trim();
  return secret && secret.length > 0 ? secret : null;
}

export function isAuthConfigured(): boolean {
  return getAuthSecret() !== null;
}

interface TokenPayload {
  id: string;
  email: string;
  name: string;
  iat: number;
}

function signPayload(payloadB64: string, secret: string): string {
  return createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

export function signSessionToken(user: Pick<SessionUser, 'id' | 'email' | 'name'>): string {
  const secret = getAuthSecret();
  if (!secret) {
    throw new Error('AUTH_SECRET is not configured');
  }
  const payload: TokenPayload = {
    id: user.id,
    email: user.email,
    name: user.name,
    iat: Math.floor(Date.now() / 1000),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = signPayload(payloadB64, secret);
  return `${payloadB64}.${sigB64}`;
}

export function verifySessionToken(token: string): SessionUser | null {
  const secret = getAuthSecret();
  if (!secret || typeof token !== 'string' || !token.trim()) {
    return null;
  }

  const parts = token.trim().split('.');
  if (parts.length !== 2) {
    return null;
  }

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) {
    return null;
  }

  const expectedSigB64 = signPayload(payloadB64, secret);
  const actualBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSigB64, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }

  try {
    const raw = Buffer.from(payloadB64, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as Partial<TokenPayload>;
    if (
      typeof parsed.id !== 'string' ||
      parsed.id.trim().length === 0 ||
      typeof parsed.email !== 'string' ||
      typeof parsed.name !== 'string'
    ) {
      return null;
    }
    return {
      id: parsed.id,
      email: parsed.email,
      name: parsed.name,
      mode: 'hmac',
    };
  } catch {
    return null;
  }
}

function extractCookieToken(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    if (eq === -1) continue;
    const key = pair.slice(0, eq).trim();
    if (key === name) {
      const value = pair.slice(eq + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const trimmed = authHeader.trim();
  if (trimmed.length > 7 && trimmed.slice(0, 7).toLowerCase() === 'bearer ') {
    return trimmed.slice(7).trim() || null;
  }
  return null;
}

function hasAuthJsSessionCookie(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;
  return (
    extractCookieToken(cookieHeader, 'authjs.session-token') !== null ||
    extractCookieToken(cookieHeader, '__Secure-authjs.session-token') !== null
  );
}

export async function getSessionUser(request?: Request): Promise<SessionUser | null> {
  if (!isAuthConfigured()) {
    return DEMO_USER;
  }

  if (!request) {
    return null;
  }

  const bearer = extractBearerToken(request.headers.get('authorization'));
  if (bearer) {
    return verifySessionToken(bearer);
  }

  const cookieHeader = request.headers.get('cookie');
  const cookieToken = extractCookieToken(cookieHeader, SESSION_COOKIE_NAME);
  if (cookieToken) {
    return verifySessionToken(cookieToken);
  }

  if (hasAuthJsSessionCookie(cookieHeader)) {
    try {
      const { auth } = await import('@/auth');
      const session = await auth();
      const u = session?.user;
      if (u && typeof u.id === 'string' && u.id.trim().length > 0 && typeof u.email === 'string') {
        return {
          id: u.id,
          email: u.email,
          name: typeof u.name === 'string' && u.name.trim() ? u.name : u.email.split('@')[0] || 'Adventurer',
          image: u.image ?? null,
          mode: 'oauth',
        };
      }
    } catch {
      /* Outside Next.js request scope or unconfigured session; treat as unauthenticated */
    }
  }

  return null;
}
