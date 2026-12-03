'use client';

import { LogOut, Menu } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactElement, type ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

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

const PAGE_TITLE_SLOT_ID = 'app-header-title-slot';

/**
 * Renders `children` into the AppHeader's page-title slot, so a page can put its title, view toggle
 * or tabs in the sticky header instead of a separate page heading.
 */
export function AppHeaderSlot({ children }: { children: ReactNode }): ReactElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(PAGE_TITLE_SLOT_ID)), []);
  return slot ? createPortal(children, slot) : null;
}
/**
 * Top bar of the app shell, sticky while the page scrolls. Primary navigation lives in the sidebar;
 * the header carries the mobile menu trigger, a page-title slot (filled by pages via
 * `AppHeaderSlot`), and account actions. Log out removes the token and returns to the login page.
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
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4 sm:px-6">
      <Button
        variant="ghost"
        size="icon-sm"
        className="md:hidden"
        onClick={onMenuClick}
        aria-label={t('Open navigation')}
      >
        <Menu aria-hidden />
      </Button>

      {/* Page-title slot: whatever a page renders via AppHeaderSlot. */}
      {/* On the narrowest phones the slot scrolls sideways rather than running under the actions. */}
      <div
        id={PAGE_TITLE_SLOT_ID}
        className="flex h-full min-w-0 flex-1 items-center gap-3 max-sm:overflow-x-auto max-sm:[scrollbar-width:none]"
      />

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
