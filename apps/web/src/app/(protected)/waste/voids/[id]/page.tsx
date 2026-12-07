import type { ReactElement } from 'react';

import VoidResolution from '@/containers/Waste/VoidResolution';

export default async function VoidResolutionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactElement> {
  const { id } = await params;
  return <VoidResolution id={id} />;
}
