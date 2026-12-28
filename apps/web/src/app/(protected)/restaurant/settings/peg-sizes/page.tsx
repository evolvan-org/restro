import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import PegPresetsSettings from '@/containers/PegPresetsSettings';

export const metadata: Metadata = {
  title: 'Peg Sizes | Restaurant Management System',
  description: 'Set the liquor peg sizes offered when setting a liquor up by the peg and bottle.',
};

export default function PegSizesSettingsPage(): ReactElement {
  return <PegPresetsSettings />;
}
