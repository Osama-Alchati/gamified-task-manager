import type { Viewport } from 'next';
import { Baloo_2 } from 'next/font/google';
import { Suspense } from 'react';
import QuestlineApp from '@/components/questline/QuestlineApp';

const baloo = Baloo_2({ subsets: ['latin'], weight: ['500', '700', '800'], variable: '--font-baloo' });

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

async function WorldView({ params }: { params: Promise<{ worldId: string }> }) {
  const { worldId } = await params;
  return <QuestlineApp fontClass={baloo.variable} initialWorldId={worldId} />;
}

export default function WorldPage({
  params,
}: {
  params: Promise<{ worldId: string }>;
}) {
  return (
    <Suspense fallback={<div className={`ql ${baloo.variable}`} data-w="forest" />}>
      <WorldView params={params} />
    </Suspense>
  );
}
