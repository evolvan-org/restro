'use client';

import { Permission } from '@rms/permissions';
import type { ReactElement } from 'react';

import WhatsAppSettings from '@/containers/WhatsApp/Settings';
import usePermissionGuard from '@/hooks/auth/usePermissionGuard';

export default function WhatsAppSettingsPage(): ReactElement | null {
  const allowed = usePermissionGuard([Permission.SETTINGS_READ]);
  if (!allowed) return null;
  return <WhatsAppSettings />;
}
