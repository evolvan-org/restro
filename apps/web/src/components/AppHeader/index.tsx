'use client';

import { LogOut, Menu } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { ReactElement } from 'react';

import NotificationBell from '@/components/NotificationBell';
import StaffPreferences, { useStaffLanguage } from '@/components/StaffPreferences';
import { Button } from '@/components/ui/button';
import { useLogout } from '@/store/hooks/auth';

const SETTINGS_TAB_LABELS: Record<string, string> = {
  general: 'General',
  team: 'Team',
  'dining-sections': 'Dining sections',
  tables: 'Tables',
  'table-statuses': 'Table statuses',
  'menu-categories': 'Menu categories',
  'tax-discounts': 'Tax & discounts',
  'cancellation-reasons': 'Cancellation reasons',
  'qr-ordering': 'QR ordering',
  roles: 'Roles',
  printing: 'Thermal printing',
  'waste-policy': 'Waste policy',
  'waste-reasons': 'Waste reasons',
  'void-reasons': 'Void reasons',
  'loss-detective': 'Loss Detective',
};

/**
 * Top bar of the app shell. Primary navigation lives in the sidebar; the header carries the mobile
 * menu trigger, a page-title slot, and account actions (profile, log out). Log out removes the token
 * and returns to the login page.
 */
export default function AppHeader({ onMenuClick }: { onMenuClick: () => void }): ReactElement {
  const router = useRouter();
  const logout = useLogout();
  const t = useStaffLanguage();

  const handleLogout = (): void => {
    logout();
    router.replace('/auth/login');
  };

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
        <Button
          variant="destructive-ghost"
          size="sm"
          onClick={handleLogout}
          aria-label={t('Log out')}
        >
          <LogOut aria-hidden />
          <span className="hidden sm:inline">{t('Log out')}</span>
        </Button>
      </nav>
    </header>
  );
}
