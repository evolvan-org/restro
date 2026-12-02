import type { ReactElement } from 'react';

import EntryPage from '@/containers/Waste/EntryPage';

export default async function WasteEntryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactElement> {
  const { id } = await params;
  return <EntryPage id={id} />;
}
