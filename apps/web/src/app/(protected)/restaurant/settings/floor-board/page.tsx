import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import FloorBoardSettings from '@/containers/FloorBoardSettings';

export const metadata: Metadata = {
  title: 'Floor Board Settings | Restaurant Management System',
  description: 'Set when the live floor board flags a table for attention.',
};

export default function FloorBoardSettingsPage(): ReactElement {
  return <FloorBoardSettings />;
}
