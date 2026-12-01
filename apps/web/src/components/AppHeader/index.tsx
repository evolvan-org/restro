'use client';

import { LogOut, Menu } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactElement } from 'react';

import NotificationBell from '@/components/NotificationBell';
import StaffPreferences, { useStaffLanguage } from '@/components/StaffPreferences';
import { Button } from '@/components/ui/button';
import { useLogout } from '@/store/hooks/auth';

export default function AppHeader({ onMenuClick }: { onMenuClick: () => void }): ReactElement {
  const router = useRouter();
  const pathname = usePathname();
  const logout = useLogout();
  const t = useStaffLanguage();

  const handleLogout = (): void => {
    logout();
    router.replace('/auth/login');
  };

  const inSettings =
    pathname === '/restaurant/settings' || pathname.startsWith('/restaurant/settings/');

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 sm:px-6">
      <Button
        variant="ghost"
        size="icon-sm"
        className="md:hidden"
        onClick={onMenuClick}
        aria-label={t('Open navigation')}
      >
        <Menu aria-hidden />
      </Button>

      <div className="flex-1" />
      <nav aria-label={t('Account')} className="flex items-center gap-1">
        <StaffPreferences />
        <NotificationBell />
        {!inSettings && (
          <Button variant="ghost" size="sm" onClick={handleLogout} aria-label={t('Log out')}>
            <LogOut aria-hidden />
            <span className="hidden sm:inline">{t('Log out')}</span>
          </Button>
        )}
      </nav>
    </header>
  );
}
