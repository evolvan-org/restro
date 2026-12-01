import type { Metadata } from 'next';
import type { ReactElement, ReactNode } from 'react';

import SettingsLayoutClient from '../../../../containers/RestaurantSettings/SettingsLayoutClient';

export const metadata: Metadata = {
  title: 'Settings | Restaurant Management System',
  description: 'Manage your account and restaurant.',
};

export default function RestaurantSettingsLayout({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  return <SettingsLayoutClient>{children}</SettingsLayoutClient>;
}
