import type { NextRequest } from 'next/server';
import { handlers } from '@/auth';
import { ensureDynamicRequest } from '@/app/api/_lib/route-helpers';

export async function GET(request: NextRequest) {
  await ensureDynamicRequest();
  return handlers.GET(request);
}

export async function POST(request: NextRequest) {
  await ensureDynamicRequest();
  return handlers.POST(request);
}
