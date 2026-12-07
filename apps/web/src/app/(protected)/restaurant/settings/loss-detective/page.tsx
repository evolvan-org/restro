import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import LossDetectiveSettings from '@/containers/RestaurantSettings/LossDetectiveSettings';

export const metadata: Metadata = {
  title: 'Loss Detective | Restaurant Management System',
  description: 'Loss Detective thresholds, blind counts, live flags and service periods.',
};

export default function LossDetectiveSettingsPage(): ReactElement {
  return <LossDetectiveSettings />;
}
