'use client';

import { Menu } from 'lucide-react';
import { type ReactElement, type ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import HelpMenu from '@/components/HelpMenu';
import NotificationBell from '@/components/NotificationBell';
import { useStaffLanguage } from '@/components/StaffPreferences';
import { Button } from '@/components/ui/button';
import useFeatures from '@/hooks/auth/useFeatures';

const SETTINGS_TAB_LABELS: Record<string, string> = {
  general: 'General',
  team: 'Team',
  'dining-sections': 'Dining sections',
  tables: 'Tables',
  'floor-board': 'Floor board',
  'menu-categories': 'Menu categories',
  dispatch: 'Order dispatch',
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
 * the header carries the compact navigation trigger, a page-title slot (filled by pages via
 * `AppHeaderSlot`), and notifications.
 */
export default function AppHeader({ onMenuClick }: { onMenuClick: () => void }): ReactElement {
  const t = useStaffLanguage();
  const readOnly = useFeatures().subscription?.state === 'LAPSED';

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4 sm:px-6">
      <Button
        variant="ghost"
        size="icon-sm"
        className="xl:hidden"
        onClick={onMenuClick}
        aria-label={t('Open navigation')}
      >
        <Menu aria-hidden />
      </Button>

      {/* Page-title slot: whatever a page renders via AppHeaderSlot. */}
      {/* On the narrowest phones the slot scrolls sideways rather than running under the actions. */}
      <div
        id={PAGE_TITLE_SLOT_ID}
        data-tour="page-title"
        className="flex h-full min-w-0 flex-1 items-center gap-3 max-sm:overflow-x-auto max-sm:[scrollbar-width:none]"
      />

      {readOnly && (
        <span className="shrink-0 rounded-full bg-red-900 px-2.5 py-0.5 text-xs font-semibold text-red-50">
          Read-only
        </span>
      )}

      <nav aria-label={t('Account')} className="flex items-center gap-1">
        <HelpMenu />
        <NotificationBell />
      </nav>
    </header>
  );
}
