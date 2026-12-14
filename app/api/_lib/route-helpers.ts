import { connection, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import type { SessionUser } from '@/lib/questline/types';
import { RepositoryError } from '@/lib/server/world-repository';

export async function ensureDynamicRequest(): Promise<void> {
  try {
    await connection();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('outside a request scope') || message.includes('asyncStorage')) {
      return;
    }
    throw err;
  }
}

export type AuthResult =
  | { ok: true; user: SessionUser }
  | { ok: false; response: NextResponse };

export async function requireAuthUser(request: Request): Promise<AuthResult> {
  const user = await getSessionUser(request);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Unauthorized', code: 'UNAUTHORIZED' },
        { status: 401 },
      ),
    };
  }
  return { ok: true, user };
}

export type JsonBodyResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; response: NextResponse };

function invalidJsonResponse(): NextResponse {
  return NextResponse.json(
    { error: 'Invalid JSON body', code: 'INVALID_JSON' },
    { status: 400 },
  );
}

export async function parseJsonBody(request: Request): Promise<JsonBodyResult> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return { ok: false, response: invalidJsonResponse() };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, response: invalidJsonResponse() };
  }

  return { ok: true, data: parsed as Record<string, unknown> };
}

export async function parseOptionalJsonBody(request: Request): Promise<JsonBodyResult> {
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return { ok: false, response: invalidJsonResponse() };
  }

  if (!raw.trim()) {
    return { ok: true, data: {} };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, response: invalidJsonResponse() };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, response: invalidJsonResponse() };
  }

  return { ok: true, data: parsed as Record<string, unknown> };
}

export type TzOffsetResult =
  | { ok: true; value: number | undefined }
  | { ok: false; response: NextResponse };

export function parseTzOffsetQuery(request: Request): TzOffsetResult {
  const url = new URL(request.url);
  if (!url.searchParams.has('tzOffsetMin')) {
    return { ok: true, value: undefined };
  }

  const raw = url.searchParams.get('tzOffsetMin');
  if (raw === null || raw.trim() === '') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Invalid tzOffsetMin query parameter', code: 'VALIDATION_ERROR' },
        { status: 400 },
      ),
    };
  }

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < -840 || parsed > 840) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'tzOffsetMin must be a finite number between -840 and 840',
          code: 'VALIDATION_ERROR',
        },
        { status: 400 },
      ),
    };
  }

  return { ok: true, value: parsed };
}

export function parseTzOffsetFromBodyAndQuery(
  body: Record<string, unknown>,
  request: Request,
): TzOffsetResult {
  if (body.tzOffsetMin !== undefined) {
    if (
      typeof body.tzOffsetMin !== 'number' ||
      !Number.isFinite(body.tzOffsetMin) ||
      body.tzOffsetMin < -840 ||
      body.tzOffsetMin > 840
    ) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            error: 'tzOffsetMin must be a finite number between -840 and 840',
            code: 'VALIDATION_ERROR',
          },
          { status: 400 },
        ),
      };
    }
    return { ok: true, value: body.tzOffsetMin };
  }

  return parseTzOffsetQuery(request);
}

export function validationErrorResponse(message: string, code = 'VALIDATION_ERROR'): NextResponse {
  return NextResponse.json({ error: message, code }, { status: 400 });
}

export function handleRouteError(err: unknown): NextResponse {
  if (err instanceof RepositoryError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status },
    );
  }
  console.error('[api] Unexpected route error:', err);
  return NextResponse.json(
    { error: 'Internal server error', code: 'INTERNAL_ERROR' },
    { status: 500 },
  );
}
